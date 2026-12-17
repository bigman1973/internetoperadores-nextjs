import { z } from 'zod';
import { sourceHash } from './types';
import { assertPublicDetailReport, projectPublicDetailReport } from './detail-cache';
import { compactReportPresentation } from './presentation';
import { validateFastSummary, type FastSummary } from './fast-summary';

export const RUNTIME_PRESENTATION_SCHEMA = 'PR25_RUNTIME_PRESENTATION_V1' as const;
export const RUNTIME_PRESENTATION_SCOPE = sourceHash({ environment: 'STAGING', audience: 'SUPER_ADMIN', schema: RUNTIME_PRESENTATION_SCHEMA });
export type RuntimeSource = { revision: string; sourceHash: string; heads: Array<{ period: string; id: string; version: number; hash: string; detailHash: string; summaryHash: string }> };
const internal = new Set(['reconciliationBase', 'billedIncomeProjectionBase', 'annualServicesProjectionBase', 'classificationProjectionBase', 'documentaryProjectionBase', 'contentKey', 'contractReferenceKeys']);
function strip(value: any): any {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => !internal.has(key)).map(([key, item]) => [key, strip(item)]));
  return value;
}
/** Output only: never fed back into a financial projector or published native DETAIL.
 * Copies every metric, sign, null and source. Only engine inverse patches and opaque
 * repeated matching keys are omitted; normalized invoice/quantity evidence remains. */
export function compactRuntimeReport(report: any): Record<string, any> {
  const result = projectPublicDetailReport(strip(compactReportPresentation(report)));
  assertPublicDetailReport(result);
  return result;
}
const schema = z.object({ schema: z.literal(RUNTIME_PRESENTATION_SCHEMA), scope: z.literal(RUNTIME_PRESENTATION_SCOPE),
  period: z.string().regex(/^2026-(0[1-9]|1[0-2])$/), revision: z.string().regex(/^[1-9]\d*$/), sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  snapshot: z.object({ id: z.string().uuid(), version: z.number().int().positive(), hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  summary: z.unknown(), report: z.record(z.unknown()), preparedAt: z.string().datetime(), hash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type RuntimePresentation = Omit<z.infer<typeof schema>, 'summary'> & { summary: FastSummary };
export function sealRuntimePresentation(report: any, summary: FastSummary, source: RuntimeSource): RuntimePresentation {
  const head = source.heads.find(h => h.period === report.period);
  if (!head || report.mode !== 'real' || summary.period !== report.period || summary.revision !== source.revision
    || report.snapshot?.id !== head.id || report.snapshot?.version !== head.version || report.snapshot?.sourceHash !== head.hash) throw Error('RUNTIME_PRESENTATION_HEAD_MISMATCH');
  const body = { schema: RUNTIME_PRESENTATION_SCHEMA, scope: RUNTIME_PRESENTATION_SCOPE, period: report.period,
    revision: source.revision, sourceHash: source.sourceHash, snapshot: { id: head.id, version: head.version, hash: head.hash },
    summary: validateFastSummary(summary), report: compactRuntimeReport(report), preparedAt: new Date().toISOString() };
  return validateRuntimePresentation({ ...body, hash: sourceHash(body) });
}
export function validateRuntimePresentation(value: unknown): RuntimePresentation {
  const row = schema.parse(value), { hash, ...body } = row;
  if (sourceHash(body) !== hash) throw Error('RUNTIME_PRESENTATION_HASH_MISMATCH');
  const summary = validateFastSummary(row.summary);
  const reportSnapshot = row.report.snapshot as { id?: unknown; version?: unknown; sourceHash?: unknown } | null | undefined;
  if (summary.period !== row.period || summary.revision !== row.revision || summary.snapshot.id !== row.snapshot.id
    || summary.snapshot.version !== row.snapshot.version || summary.snapshot.sourceHash !== row.snapshot.hash
    || row.report.period !== row.period || row.report.mode !== 'real' || reportSnapshot?.id !== row.snapshot.id
    || reportSnapshot?.version !== row.snapshot.version || reportSnapshot?.sourceHash !== row.snapshot.hash) throw Error('RUNTIME_PRESENTATION_HEAD_MISMATCH');
  assertPublicDetailReport(row.report);
  return { ...row, summary };
}
