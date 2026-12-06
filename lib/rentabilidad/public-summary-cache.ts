import { z } from 'zod';
import { sourceHash } from './types';

/** Deliberately NOT a BusinessBlocks replacement: documents, free text, customer/staff IDs,
 * source graphs and personal detail never enter this DTO. Existing readers stay intact.
 * No connection, env, global cache, writer, timer or side effect at import time. */
export const PUBLIC_SUMMARY_SCHEMA = 'io-rentabilidad-public-summary-20261205-v1' as const;
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
const ids = ['IO_TELECOM', 'DRAXTON_RECURRENTE', 'INSTALACIONES_PROYECTOS', 'IT_EXTERNO', 'MAYORISTA', 'SIN_CLASIFICAR', 'TOTAL', 'PUENTE_CONCILIACION', 'INSTALACIONES_DRAXTON', 'INSTALACIONES_RESTO'] as const;
export const SUMMARY_NUMERIC_FIELDS = ['income', 'cost', 'knownCost', 'estimatedCost', 'margin', 'marginPct', 'personal', 'afterPersonal', 'weightPct', 'weightInBlockPct', 'marginIncome', 'excludedMarginIncome', 'analyticalIncome', 'observedIncome', 'afterPersonalMarginPct'] as const;
export const SUMMARY_BOOLEAN_FIELDS = ['personalEstimated', 'provisional', 'incomeCoverageComplete', 'costCoverageComplete'] as const;
export const SUMMARY_RECONCILIATION_NUMBERS = ['baseIncome', 'analyticalPartitionIncome', 'knownBaseIncome', 'incomeIncompleteCount', 'analyticalDifference', 'observedLedgerIncome', 'excludedLedgerIncome', 'productionIoIncludingIT', 'seriesReplacementIncome', 'matchedLedgerIncome', 'unresolvedLedgerIncome', 'overlapReserveIncome', 'provisionalBaseIncome', 'provisionalPartitionIncome', 'unresolvedSubsetIncome', 'unresolvedSubsetCost', 'unrepresentedOneOffIncome', 'displayedBlocksIncome', 'ledgerBasisIncome', 'analyticalReferenceIncome', 'ledgerToAnalyticalDifference', 'bridgeIncome', 'additiveIncomeDifference', 'additionalLedgerIncome', 'unresolvedDocumentCount'] as const;
const nullableNumber = z.number().finite().nullable();
const numericShape = Object.fromEntries(SUMMARY_NUMERIC_FIELDS.map(k => [k, nullableNumber.optional()])) as Record<typeof SUMMARY_NUMERIC_FIELDS[number], z.ZodOptional<typeof nullableNumber>>;
const booleanShape = Object.fromEntries(SUMMARY_BOOLEAN_FIELDS.map(k => [k, z.boolean().optional()])) as Record<typeof SUMMARY_BOOLEAN_FIELDS[number], z.ZodOptional<z.ZodBoolean>>;
const baseMetric = z.object({ id: z.enum(ids), ...numericShape, ...booleanShape,
  income: nullableNumber, cost: nullableNumber, knownCost: nullableNumber, estimatedCost: nullableNumber, margin: nullableNumber, marginPct: nullableNumber, personal: nullableNumber, afterPersonal: nullableNumber, weightPct: nullableNumber, marginIncome: nullableNumber, excludedMarginIncome: nullableNumber,
  status: z.enum(['REAL', 'ESTIMADO', 'PENDIENTE', 'OBSERVADO_NO_CONSOLIDABLE']),
  costStatus: z.enum(['ESTIMADO', 'MANUAL', 'DOCUMENTAL', 'PENDIENTE']).optional(),
  excludedMarginBlocks: z.array(z.object({ id: z.enum(ids), income: nullableNumber }).strict()).max(8).optional(),
}).strict();
const metric = baseMetric.extend({ installationSubgroups: z.array(baseMetric).max(2).optional() }).strict();
const reconciliation = z.object({ ...Object.fromEntries(SUMMARY_RECONCILIATION_NUMBERS.map(k => [k, nullableNumber.optional()])) as Record<typeof SUMMARY_RECONCILIATION_NUMBERS[number], z.ZodOptional<typeof nullableNumber>>,
  fiscalReconciled: z.literal(false), overlap: z.enum(['UNKNOWN', 'VERIFIED_DISJOINT']),
  totalBasis: z.enum(['KNOWN_ANALYTICAL_WITH_UNRESOLVED_SUBSET', 'INVOICE_LEDGER_PROVISIONAL']).optional(),
  analyticalCoverage: z.object({ lineCount: z.number().int().nonnegative(), identifiedLineCount: z.number().int().nonnegative(), seriesLineCount: z.number().int().nonnegative(), verified: z.boolean() }).strict().optional(),
}).strict();
const periodSchema = z.object({ month: month.optional(), periodState: z.object({ state: z.enum(['ABIERTO','ACUMULADO_CERRADO']), asOf: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/), reasonCode: z.enum(['DRAXTON_EMISSIONS_PENDING','OPEN_PERIODS_EXCLUDED']), reason: z.string().max(1000), evidence: z.string().max(200) }).strict().optional(), closedThrough: month.optional(), excludedOpenMonths: z.array(month).max(12).optional(), blocks: z.array(metric).length(5), unclassified: metric, total: metric, bridge: metric.optional(), reconciliation }).strict();
const summarySchema = z.object({ schema: z.literal(PUBLIC_SUMMARY_SCHEMA), engine: z.string().regex(/^20\d{2}-\d{2}-\d{2}\.[a-z0-9.-]+$/), period: month,
  months: z.array(periodSchema).length(12), selected: periodSchema, ytd: periodSchema,
}).strict();
export type PublicBlocksSummary = z.infer<typeof summarySchema>;
const own = (o: any, k: string) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
function pick(row: any, keys: readonly string[]) { return Object.fromEntries(keys.filter(k => own(row, k) && row[k] !== undefined).map(k => [k, row[k]])); }
function projectMetric(row: any): any {
  return { ...pick(row, ['id', 'status', 'costStatus', ...SUMMARY_NUMERIC_FIELDS, ...SUMMARY_BOOLEAN_FIELDS]),
    ...(row.excludedMarginBlocks ? { excludedMarginBlocks: row.excludedMarginBlocks.map((r: any) => pick(r, ['id', 'income'])) } : {}),
    ...(row.installationSubgroups ? { installationSubgroups: row.installationSubgroups.map(projectMetric) } : {}) };
}
function projectPeriod(row: any) {
  return { ...pick(row, ['month','periodState','closedThrough','excludedOpenMonths']), blocks: row.blocks.map(projectMetric), total: projectMetric(row.total), unclassified: projectMetric(row.unclassified),
    ...(row.bridge ? { bridge: projectMetric(row.bridge) } : {}),
    reconciliation: { ...pick(row.reconciliation, [...SUMMARY_RECONCILIATION_NUMBERS, 'fiscalReconciled', 'overlap', 'totalBasis']),
      ...(row.reconciliation.analyticalCoverage ? { analyticalCoverage: pick(row.reconciliation.analyticalCoverage, ['lineCount', 'identifiedLineCount', 'seriesLineCount', 'verified']) } : {}) } };
}
export function validatePublicSummaryPeriod(raw: unknown) {
  const p = periodSchema.parse(raw);
  if (JSON.stringify(p.blocks.map(b => b.id)) !== JSON.stringify(ids.slice(0,5)) || p.total.id !== 'TOTAL'
    || p.unclassified.id !== 'SIN_CLASIFICAR' || p.bridge && p.bridge.id !== 'PUENTE_CONCILIACION') throw Error('SUMMARY_BLOCK_IDENTITY_INVALID');
  return p;
}
export function validatePublicSummary(raw: unknown): PublicBlocksSummary {
  const value = summarySchema.parse(raw), expected = Array.from({ length: 12 }, (_, i) => `${value.period.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`);
  if (JSON.stringify(value.months.map(m => m.month)) !== JSON.stringify(expected)) throw Error('SUMMARY_YEAR_COVERAGE_REQUIRED');
  for (const p of [...value.months, value.ytd, value.selected]) {
    if (JSON.stringify(p.blocks.map(b => b.id)) !== JSON.stringify(ids.slice(0, 5)) || p.total.id !== 'TOTAL' || p.unclassified.id !== 'SIN_CLASIFICAR' || p.bridge && p.bridge.id !== 'PUENTE_CONCILIACION') throw Error('SUMMARY_BLOCK_IDENTITY_INVALID');
  }
  if (sourceHash(value.selected) !== sourceHash(value.months.find(m => m.month === value.period))) throw Error('SUMMARY_SELECTED_MONTH_MISMATCH');
  return value;
}
/** No rounding, coercion, sum, allocation or monetary arithmetic. Copies accepted primitives exactly. */
export function projectPublicSummary(blocks: any): PublicBlocksSummary {
  return validatePublicSummary({ schema: PUBLIC_SUMMARY_SCHEMA, engine: blocks.engine, period: blocks.period,
    months: blocks.months.map(projectPeriod), selected: projectPeriod(blocks.selected), ytd: projectPeriod(blocks.ytd) });
}
const scopeSchema = z.object({ environment: z.enum(['STAGING', 'PRODUCTION']), tenantHash: sha, audienceHash: sha }).strict();
export type SummaryScope = z.infer<typeof scopeSchema>;
const headSchema = z.object({ publicationId: z.string().uuid(), publicationVersion: z.number().int().positive(), manifestHash: sha,
  publicationPayloadHash: sha, sourcePin: sha, sourceRevision: z.string().regex(/^\d+$/), reportHash: sha, projectionHash: sha,
  engine: summarySchema.shape.engine, period: month, mode: z.literal('real'), schema: z.literal(PUBLIC_SUMMARY_SCHEMA),
  /** FULL_SOURCE_PIN_V1 is valid but not cheap. Transactional revision requires ALL dependency writes
   * (including delete/truncate/private inputs) to invalidate atomically. No timestamp/MAX(xmin)/TTL proof. */
  validity: z.enum(['FULL_SOURCE_PIN_V1', 'TRANSACTIONAL_REVISION_V1']),
}).strict();
export type SummaryHead = z.infer<typeof headSchema>;
const envelopeSchema = z.object({ scope: scopeSchema, head: headSchema, dtoHash: sha, dto: summarySchema }).strict();
export type SummaryEnvelope = z.infer<typeof envelopeSchema>;
export function sealPublicSummary(scope: SummaryScope, head: SummaryHead, blocks: any): SummaryEnvelope {
  scopeSchema.parse(scope); headSchema.parse(head); const dto = projectPublicSummary(blocks);
  if (dto.period !== head.period || dto.engine !== head.engine || sourceHash(dto) !== head.projectionHash) throw Error('SUMMARY_HEAD_MISMATCH');
  return { scope: { ...scope }, head: { ...head }, dtoHash: sourceHash(dto), dto };
}
export function validateSummaryEnvelope(raw: unknown, scope: SummaryScope, head: SummaryHead): SummaryEnvelope {
  const row = envelopeSchema.parse(raw); validatePublicSummary(row.dto);
  if (sourceHash(row.scope) !== sourceHash(scope) || sourceHash(row.head) !== sourceHash(head) || row.dtoHash !== sourceHash(row.dto)
    || row.dtoHash !== head.projectionHash || row.dto.period !== head.period || row.dto.engine !== head.engine) throw Error('SUMMARY_SEAL_MISMATCH');
  return row;
}
export interface SummaryReadTransaction {
  /** Adapter validates connection URL BEFORE creating client, and proves these in the same RO snapshot. */
  identity(): Promise<{ database: string; user: string; readOnly: string; isolation: string }>;
  /** Must check current revision AND projection-ready revision, not just published version. Returns null if dirty. */
  head(period: string): Promise<SummaryHead | null>;
  /** Immutable, persisted public row selected by ALL head/scope fields; no source/report payload. */
  projection(scope: SummaryScope, head: SummaryHead): Promise<unknown | null>;
}
export interface SummaryCacheDependencies {
  /** Existing live ACL gate, run for EVERY call before opening tx or consulting memory. No sessions stored. */
  authorize(): Promise<SummaryScope>;
  readOnlySnapshot<T>(scope: SummaryScope, operation: (tx: SummaryReadTransaction) => Promise<T>): Promise<T>;
}
/** An explicitly owned, bounded per-integration cache. Persistence is provided by the adapter, NOT memory.
 * Cold instance reads head + one sealed projection; warm calls still prove ACL/identity/current head.
 * Not wired into Stage/Production until durable revision/publisher contracts are reviewed. */
export function createPublicSummaryReader(deps: SummaryCacheDependencies, maxEntries = 24) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 120) throw Error('SUMMARY_CACHE_BOUND_INVALID');
  const cache = new Map<string, string>(), inflight = new Map<string, Promise<string | null>>();
  return async (period: string): Promise<PublicBlocksSummary | null> => {
    month.parse(period); const scope = scopeSchema.parse(await deps.authorize());
    return deps.readOnlySnapshot(scope, async tx => {
      const id = await tx.identity(), production = scope.environment === 'PRODUCTION';
      if (id.database !== (production ? 'railway' : 'io_staging_finanzas') || id.user !== (production ? 'postgres' : 'io_staging_finanzas')
        || id.readOnly !== 'on' || id.isolation !== 'repeatable read') throw Error('SUMMARY_READ_IDENTITY_REQUIRED');
      const rawHead = await tx.head(period); if (!rawHead) return null;
      const head = headSchema.parse(rawHead); if (head.period !== period) throw Error('SUMMARY_HEAD_MISMATCH');
      const key = sourceHash({ scope, head });
      // Strings make both stored and returned values mutation-isolated without sharing object references.
      const hit = cache.get(key); if (hit) { cache.delete(key); cache.set(key, hit); return JSON.parse(hit); }
      const pending = inflight.get(key); if (pending) { const text = await pending; return text === null ? null : JSON.parse(text); }
      // Bound ongoing reads too. At capacity a caller reads its own immutable row (no shared promise).
      const load = async () => {
        const raw = await tx.projection(scope, head); if (raw === null) return null;
        const row = validateSummaryEnvelope(raw, scope, head), text = JSON.stringify(row.dto);
        cache.set(key, text); while (cache.size > maxEntries) cache.delete(cache.keys().next().value!);
        return text;
      };
      const promise = load(), shared = inflight.size < maxEntries;
      if (shared) inflight.set(key, promise);
      try { const text = await promise; return text === null ? null : JSON.parse(text); }
      finally { if (shared && inflight.get(key) === promise) inflight.delete(key); }
    });
  };
}
