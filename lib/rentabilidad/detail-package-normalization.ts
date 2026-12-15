import { z } from 'zod';
import type { DetailCacheRow, PreparedDetailCacheYear } from './detail-cache';

/** Normalize one month at a time, avoiding the annual JSON string/object pair. */
const metadataSchema = z.object({
  schema: z.literal('io-rentabilidad-detail-prepared-20261206-v1'),
  environment: z.enum(['STAGING', 'PRODUCTION']), year: z.string().regex(/^20\d{2}$/),
  mode: z.enum(['real', 'contratado']), revision: z.string().regex(/^[1-9]\d*$/),
  sourcePin: z.string().regex(/^[a-f0-9]{64}$/),
  pins: z.record(z.string().regex(/^[a-f0-9]{64}$/)),
  seal: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type DetailPackageValidation = Readonly<{
  /** Private native validator: input must already cross this module's JSON boundary. */
  validateNormalizedRow: (raw: unknown) => DetailCacheRow;
  sourceHash: (raw: unknown) => string;
  nativeValidate: (raw: unknown) => PreparedDetailCacheYear;
}>;

/** No caché, E/S ni cambio de guarda. Cada fila conserva la normalización JSON y
 * las comprobaciones completas de privacidad/tamaño/sello del validador nativo.
 * Un objeto con semántica JSON personalizada usa el camino nativo sin optimizar.
 */
export function normalizeAndValidateDetailPackage(
  raw: unknown, validation: DetailPackageValidation,
): PreparedDetailCacheYear {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
    || Object.getPrototypeOf(raw) !== Object.prototype
    || 'toJSON' in raw) return validation.nativeValidate(raw);
  // Do not eagerly invoke root/array accessors or alter custom JSON error paths.
  if (Object.values(Object.getOwnPropertyDescriptors(raw)).some(d => d.get || d.set)) return validation.nativeValidate(raw);
  const entries = Object.entries(raw);
  const inputRows = entries.find(([key]) => key === 'rows')?.[1];
  if (!Array.isArray(inputRows) || inputRows.length !== 12) return validation.nativeValidate(raw);
  if ('toJSON' in inputRows || Object.values(Object.getOwnPropertyDescriptors(inputRows)).some(d => d.get || d.set)
    || Array.from(inputRows).some(row => row === null || typeof row !== 'object' || Array.isArray(row)
      || Object.getPrototypeOf(row) !== Object.prototype || 'toJSON' in row)) {
    return validation.nativeValidate(raw);
  }
  const pins = entries.find(([key]) => key === 'pins')?.[1];
  if (pins === null || typeof pins !== 'object' || Array.isArray(pins) || Object.getPrototypeOf(pins) !== Object.prototype
    || Object.values(Object.getOwnPropertyDescriptors(pins)).some(d => d.get || d.set)
    || Object.values(pins).some(value => typeof value !== 'string')) return validation.nativeValidate(raw);
  const keys = new Set(['schema', 'environment', 'year', 'mode', 'revision', 'sourcePin', 'pins', 'rows', 'seal']);
  if (entries.some(([key, value]) => key !== 'rows' && key !== 'pins'
    && (typeof value === 'bigint' || typeof value === 'object' && value !== null
      || !keys.has(key) && value !== undefined && typeof value !== 'function' && typeof value !== 'symbol'))) {
    return validation.nativeValidate(raw);
  }
  const metadataResult = metadataSchema.safeParse(JSON.parse(JSON.stringify(
    Object.fromEntries(entries.filter(([key]) => key !== 'rows')),
  )));
  if (!metadataResult.success) return validation.nativeValidate(raw);
  const metadata = metadataResult.data;
  // All JSON errors precede row schema/privacy errors, as at the annual boundary.
  // Only one month's JSON string exists at a time; no annual JSON string is made.
  const normalizedRows: unknown[] = Array.from(inputRows, row => JSON.parse(JSON.stringify(row)));
  const rows = normalizedRows.map(validation.validateNormalizedRow);
  const { seal, ...rest } = metadata;
  const body = { ...rest, rows };
  if (seal !== validation.sourceHash(body) || rows.some((row, i) =>
    row.environment !== metadata.environment || row.mode !== metadata.mode
    || row.period !== `${metadata.year}-${String(i + 1).padStart(2, '0')}`
    || row.head.revision !== metadata.revision || row.sourcePin !== metadata.sourcePin)) {
    throw Error('DETAIL_CACHE_PACKAGE_MISMATCH');
  }
  return { ...rest, rows, seal };
}
