import { z } from 'zod';
import { BUSINESS_BLOCKS_ENGINE } from './bloques';
import { compactReportPresentation } from './presentation';
import { sourceHash } from './types';
import { normalizeAndValidateDetailPackage } from './detail-package-normalization';

/** A separate full-report transport, NEVER a FastSummary field or a private staff cache.
 * No database, process cache, HTTP, environment mutation or monetary arithmetic here. */
export const DETAIL_CACHE_SCHEMA = 'io-rentabilidad-public-detail-20261206-v1' as const;
export const DETAIL_CACHE_CONVERSION = 'compact-mode-public-detail-v1' as const;
export const DETAIL_CACHE_PACKAGE = 'io-rentabilidad-detail-prepared-20261206-v1' as const;
export const DETAIL_CACHE_MAX_BYTES = 32 * 1024 * 1024;
export type DetailEnvironment = 'STAGING' | 'PRODUCTION';
export type DetailMode = 'real' | 'contratado';
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const period = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export const detailHeadSchema = z.object({ revision: z.string().regex(/^[1-9]\d*$/), id: z.string().uuid(),
  version: z.number().int().positive(), hash: sha }).strict();
export type DetailHead = z.infer<typeof detailHeadSchema>;
export const detailPrincipalSchema = z.object({ actorId: z.literal(3), principalId: z.literal(3),
  isImpersonating: z.literal(false), globalReadOnly: z.boolean() }).strict();
export type DetailPrincipal = z.infer<typeof detailPrincipalSchema>;
export function detailCacheScope(environment: DetailEnvironment) {
  return sourceHash({ environment, database: environment === 'PRODUCTION' ? 'railway' : 'io_staging_finanzas',
    tenant: 'internet-operadores', audience: 'rentabilidad-superadmin-public-aggregate', schema: DETAIL_CACHE_SCHEMA });
}
// Closed ROOT allowlist. Live status/history is deliberately not persisted: a run
// can change without a financial source revision. Private editors use their own ACL APIs.
const PUBLIC_REPORT_FIELDS = [ 'period', 'mode', 'generatedAt', 'summary', 'products', 'monthly', 'clients',
  'comparison', 'alerts', 'rules', 'productCatalog', 'externalCosts', 'controls', 'references', 'referenceSummary',
  'initialCostByInvoiceMonth', 'notices', 'imputaciones', 'consolidated', 'draxtonProjects', 'draxtonBillingSource',
  'serviceDevengo', 'businessBlockMonthlyCostsVersion', 'businessBlockMonthlyCosts', 'businessBlocks', 'snapshot', 'snapshots',
  'periodState', 'nativeInstallationDocuments', 'meetingProjection',
] as const;
const PUBLIC_ROOTS = new Set<string>(PUBLIC_REPORT_FIELDS);
// Whole person-bearing objects disappear, not just their identity (which would
// otherwise leave an individual salary next to an anonymous label).
const PERSON_ID = /^(employee_?id|empleado_?id|staffKey|personalContratoDraxtonId|personal_contrato_draxton_id)$/i;
const PRIVATE_KEY = /^(people|persons|employees|empleados|staff|payroll|nominas|nóminas|monthlyCostCents|currentConfig|config|configuration|imputacionesByMonth|draxtonCostsByMonth|salary|salario|costeTotalEmpresa|coste_total_empresa|coste_hora_actual|gastosDesplazamiento|gastos_desplazamiento|personalAsignado|assignmentIds|assignmentId|employeeCosts|individualCosts|simulationToken|requestHash|password|secret|accessToken|refreshToken|iban|cuentaCargo|rawOcr|datosOcrRaw|datos_ocr_raw|session|sessions|credentials)$/i;
const DANGEROUS_KEY = /^(?:__proto__|constructor|prototype)$|password|credential|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|secret/i;
const OMIT = Symbol('private');
function project(value: any, depth = 0): any {
  if (depth > 40) throw Error('DETAIL_CACHE_DEPTH_INVALID');
  if (Array.isArray(value)) {
    if (value.length > 100_000) throw Error('DETAIL_CACHE_CENSUS_INVALID');
    return value.map(v => project(v, depth + 1)).filter(v => v !== OMIT);
  }
  if (value && typeof value === 'object') {
    if (Object.keys(value).some(k => PERSON_ID.test(k))) return OMIT;
    return Object.fromEntries(Object.entries(value).filter(([k]) => !PRIVATE_KEY.test(k) && !DANGEROUS_KEY.test(k))
      .map(([k,v]) => [k,project(v,depth+1)]).filter(([,v]) => v !== OMIT));
  }
  if (value === null || ['string','boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value)) return value;
  throw Error('DETAIL_CACHE_JSON_INVALID');
}
export function assertPublicDetailReport(value: any, depth = 0): void {
  if (depth > 40) throw Error('DETAIL_CACHE_DEPTH_INVALID');
  if (Array.isArray(value)) { if (value.length > 100_000) throw Error('DETAIL_CACHE_CENSUS_INVALID'); for (const v of value) assertPublicDetailReport(v,depth+1); return; }
  if (value && typeof value === 'object') {
    for (const [k,v] of Object.entries(value)) {
      if (PRIVATE_KEY.test(k) || PERSON_ID.test(k) || DANGEROUS_KEY.test(k) || depth === 0 && !PUBLIC_ROOTS.has(k)) throw Error('DETAIL_CACHE_PRIVATE_DATA');
      assertPublicDetailReport(v,depth+1);
    }
    return;
  }
  if (!(value === null || ['string','boolean'].includes(typeof value) || typeof value === 'number' && Number.isFinite(value))) throw Error('DETAIL_CACHE_JSON_INVALID');
}
/** Identical projection on cache HIT and legacy fallback. Clones before compacting;
 * numbers, explicit nulls, signs and pending flags are copied, never recomputed. */
export function projectPublicDetailReport(raw: any): Record<string, any> {
  const compact = compactReportPresentation(JSON.parse(JSON.stringify(raw)));
  const selected = Object.fromEntries(PUBLIC_REPORT_FIELDS.filter(k => Object.prototype.hasOwnProperty.call(compact,k)).map(k => [k,compact[k]]));
  const report = project(selected);
  assertPublicDetailReport(report);
  if (Buffer.byteLength(JSON.stringify(report),'utf8') >= DETAIL_CACHE_MAX_BYTES) throw Error('DETAIL_CACHE_TOO_LARGE');
  return report;
}
const rowSchema = z.object({ schema: z.literal(DETAIL_CACHE_SCHEMA), conversion: z.literal(DETAIL_CACHE_CONVERSION),
  environment: z.enum(['STAGING','PRODUCTION']), scope: sha, engine: z.literal(BUSINESS_BLOCKS_ENGINE), period,
  mode: z.enum(['real','contratado']), head: detailHeadSchema, sourcePin: sha,
  reportHash: sha, parityHash: sha, preparedAt: z.string().datetime({offset:true}), report: z.record(z.unknown()), seal: sha }).strict();
export type DetailCacheRow = z.infer<typeof rowSchema>;
export function sealDetailReport(raw: any, context: { environment: DetailEnvironment; mode: DetailMode; period: string; head: DetailHead; sourcePin: string; preparedAt: string }): DetailCacheRow {
  const report = projectPublicDetailReport(raw), reportHash = sourceHash(report);
  const body = { schema: DETAIL_CACHE_SCHEMA, conversion: DETAIL_CACHE_CONVERSION, environment: context.environment,
    scope: detailCacheScope(context.environment), engine: BUSINESS_BLOCKS_ENGINE, period: context.period, mode: context.mode,
    head: context.head, sourcePin: context.sourcePin, reportHash, parityHash: reportHash, preparedAt: context.preparedAt, report };
  return validateDetailCacheRow({ ...body,seal:sourceHash(body) });
}
export function validateDetailCacheRow(raw: unknown): DetailCacheRow {
  return validateNormalizedDetailCacheRow(JSON.parse(JSON.stringify(raw)));
}
/** Private: only the external row or whole-package JSON clone may enter here. */
function validateNormalizedDetailCacheRow(raw: unknown): DetailCacheRow {
  const r = rowSchema.parse(raw); assertPublicDetailReport(r.report);
  const {seal,...body}=r;
  if (r.scope !== detailCacheScope(r.environment) || r.reportHash !== sourceHash(r.report) || r.parityHash !== r.reportHash
    || seal !== sourceHash(body) || r.report.period !== r.period || r.report.mode !== r.mode
    || r.report.businessBlocks && (r.mode !== 'real' || (r.report.businessBlocks as any).engine !== r.engine
      || (r.report.businessBlocks as any).period !== r.period)) throw Error('DETAIL_CACHE_SEAL_MISMATCH');
  if (Buffer.byteLength(JSON.stringify(r),'utf8') >= DETAIL_CACHE_MAX_BYTES) throw Error('DETAIL_CACHE_TOO_LARGE');
  return r;
}
export function assertDetailCacheContext(r: DetailCacheRow, expected: { environment: DetailEnvironment; period: string; mode: DetailMode; head: DetailHead }) {
  if (r.environment !== expected.environment || r.scope !== detailCacheScope(expected.environment) || r.period !== expected.period
    || r.mode !== expected.mode || sourceHash(r.head) !== sourceHash(expected.head)) throw Error('DETAIL_CACHE_HEAD_MISMATCH');
}
const packageSchema = z.object({ schema: z.literal(DETAIL_CACHE_PACKAGE), environment: z.enum(['STAGING','PRODUCTION']),
  year: z.string().regex(/^20\d{2}$/), mode: z.enum(['real','contratado']), revision: z.string().regex(/^[1-9]\d*$/),
  sourcePin: sha, pins: z.record(sha), rows: z.array(z.unknown()).length(12), seal: sha }).strict();
export type PreparedDetailCacheYear = Omit<z.infer<typeof packageSchema>,'rows'> & {rows:DetailCacheRow[]};
export function validatePreparedDetailCacheYear(raw: unknown): PreparedDetailCacheYear {
  return normalizeAndValidateDetailPackage(raw, { validateNormalizedRow: validateNormalizedDetailCacheRow,
    sourceHash, nativeValidate: validatePreparedDetailCacheYearNative });
}
/** Custom JSON semantics and malformed package shapes keep the original boundary. */
function validatePreparedDetailCacheYearNative(raw: unknown): PreparedDetailCacheYear {
  const p = packageSchema.parse(JSON.parse(JSON.stringify(raw))), rows = p.rows.map(validateNormalizedDetailCacheRow), {seal,...body}=p;
  if (seal !== sourceHash(body) || rows.some((r,i) => r.environment !== p.environment || r.mode !== p.mode
    || r.period !== `${p.year}-${String(i+1).padStart(2,'0')}` || r.head.revision !== p.revision || r.sourcePin !== p.sourcePin)) throw Error('DETAIL_CACHE_PACKAGE_MISMATCH');
  return {...p,rows};
}
/** No object references from a caller are retained by the transport. */
export function detailCacheReport(row: DetailCacheRow) { return JSON.parse(JSON.stringify(validateDetailCacheRow(row).report)); }
