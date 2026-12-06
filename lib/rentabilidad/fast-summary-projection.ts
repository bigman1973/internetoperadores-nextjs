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
  label: z.string().max(500).optional(), costLabel: z.string().max(1000).optional(),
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
function projectMetric(row: any, presentation = false): any {
  return { ...pick(row, ['id', 'status', 'costStatus', ...(presentation ? ['label','costLabel'] : []), ...SUMMARY_NUMERIC_FIELDS, ...SUMMARY_BOOLEAN_FIELDS]),
    ...(row.excludedMarginBlocks ? { excludedMarginBlocks: row.excludedMarginBlocks.map((r: any) => pick(r, ['id', 'income'])) } : {}),
    ...(row.installationSubgroups ? { installationSubgroups: row.installationSubgroups.map((r:any)=>projectMetric(r,presentation)) } : {}) };
}
function projectPeriod(row: any, presentation = false) {
  return { ...pick(row, ['month','periodState','closedThrough','excludedOpenMonths']), blocks: row.blocks.map((r:any)=>projectMetric(r,presentation)), total: projectMetric(row.total,presentation), unclassified: projectMetric(row.unclassified,presentation),
    ...(row.bridge ? { bridge: projectMetric(row.bridge,presentation) } : {}),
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
export function projectPublicSummary(blocks: any, presentation = false): PublicBlocksSummary {
  return validatePublicSummary({ schema: PUBLIC_SUMMARY_SCHEMA, engine: blocks.engine, period: blocks.period,
    months: blocks.months.map((r:any)=>projectPeriod(r,presentation)), selected: projectPeriod(blocks.selected,presentation), ytd: projectPeriod(blocks.ytd,presentation) });
}
