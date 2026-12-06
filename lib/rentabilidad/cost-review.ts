export type CostReview = {
  version: string;
  asOf: string;
  sourceLabel: string;
  status: 'PROPUESTA_NO_APLICADA';
  summary: string[];
  months: Array<{
    month: string;
    zoomIncome: number | null;
    zoomCostBefore: number | null;
    zoomCostProposed: number | null;
    ioAfterBefore: number | null;
    ioAfterProposed: number | null;
    consolidatedAfterBefore: number | null;
    consolidatedAfterProposed: number | null;
    note: string;
  }>;
  invoices: Array<{
    topic: 'ZOOM' | 'TELEFONICA' | 'CLASIFICACION';
    provider: string;
    number: string;
    date: string;
    client: string;
    base: number | null;
    currentBlock: string;
    proposedBlock: string;
    evidence: string;
    state: 'ACREDITADO' | 'PROPUESTO' | 'PENDIENTE';
  }>;
  pending: string[];
};

type Environment = Record<string, string | undefined>;
export type CostReviewLoader = () => Promise<{ default: unknown }>;

/** Exact closed copy of businessBlocksStageConfigured in bloques-reader.ts.
 * Do not import that reader: this surface must not load its financial/DB graph.
 * Any change to the original guard requires updating this copy and its parity test.
 */
export function costReviewStageConfigured(env: Environment = process.env): boolean {
  if (env.FINANCE_STAGING_SANDBOX !== '1' || env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.IO_PRODUCTION_READ_ONLY === '1') return false;
  try {
    const url = new URL(env.DATABASE_URL ?? '');
    return ['postgres:', 'postgresql:'].includes(url.protocol) && url.hostname === 'yamanote.proxy.rlwy.net' && url.port === '34880'
      && url.pathname === '/io_staging_finanzas' && decodeURIComponent(url.username) === 'io_staging_finanzas';
  } catch { return false; }
}

const invalid = (): never => { throw new Error('COST_REVIEW_MANIFEST_INVALID'); };
const object = (value: unknown, keys: string[]): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid();
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).length !== keys.length || keys.some(key => !descriptors[key] || !('value' in descriptors[key]))) return invalid();
  // Exact allowlist rejects OCR, credentials, private staff, emails, accounts and
  // other nested payloads as fields, rather than silently serializing them.
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 4000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)
    || /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/.test(value) || /[a-z][a-z\d+.-]*:\/\/[^\s/]*@/i.test(value)) return invalid();
  return value;
};
const amount = (value: unknown): number | null => value === null ? null : typeof value === 'number' && Number.isFinite(value) ? value : invalid();
const list = (value: unknown, limit: number): unknown[] => Array.isArray(value) && value.length <= limit ? value : invalid();
const choice = <T extends string>(value: unknown, options: readonly T[]): T => typeof value === 'string' && options.includes(value as T) ? value as T : invalid();

/** Closed public projection only. Text must be curated business evidence, never
 * raw invoice/OCR payloads, personal lines, staff identities or credentials.
 * Builds a separate DTO; it neither accepts nor modifies a financial report.
 */
export function validateCostReview(value: unknown): CostReview {
  const review = object(value, ['version', 'asOf', 'sourceLabel', 'status', 'summary', 'months', 'invoices', 'pending']);
  const months = list(review.months, 12).map(value => {
    const row = object(value, ['month', 'zoomIncome', 'zoomCostBefore', 'zoomCostProposed', 'ioAfterBefore', 'ioAfterProposed', 'consolidatedAfterBefore', 'consolidatedAfterProposed', 'note']);
    const month = text(row.month);
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return invalid();
    return { month, zoomIncome: amount(row.zoomIncome), zoomCostBefore: amount(row.zoomCostBefore), zoomCostProposed: amount(row.zoomCostProposed),
      ioAfterBefore: amount(row.ioAfterBefore), ioAfterProposed: amount(row.ioAfterProposed), consolidatedAfterBefore: amount(row.consolidatedAfterBefore),
      consolidatedAfterProposed: amount(row.consolidatedAfterProposed), note: text(row.note) };
  });
  if (new Set(months.map(row => row.month)).size !== months.length) return invalid();
  const invoices = list(review.invoices, 500).map(value => {
    const row = object(value, ['topic', 'provider', 'number', 'date', 'client', 'base', 'currentBlock', 'proposedBlock', 'evidence', 'state']);
    return { topic: choice(row.topic, ['ZOOM', 'TELEFONICA', 'CLASIFICACION'] as const), provider: text(row.provider), number: text(row.number),
      date: text(row.date), client: text(row.client), base: amount(row.base), currentBlock: text(row.currentBlock), proposedBlock: text(row.proposedBlock),
      evidence: text(row.evidence), state: choice(row.state, ['ACREDITADO', 'PROPUESTO', 'PENDIENTE'] as const) };
  });
  return { version: text(review.version), asOf: text(review.asOf), sourceLabel: text(review.sourceLabel),
    status: choice(review.status, ['PROPUESTA_NO_APLICADA'] as const), summary: list(review.summary, 30).map(text), months, invoices,
    pending: list(review.pending, 100).map(text) };
}

/** Called by the authenticated page only. No queries, writes, sessions or network.
 * The injectable loader is for offline SYNTH tests; production uses the manifest.
 * Guard BEFORE invoking even the loader, so production never imports its data.
 */
export async function getStagingCostReview(
  env: Environment = process.env,
  load: CostReviewLoader = () => import('./cost-review-data'),
): Promise<CostReview | null> {
  if (!costReviewStageConfigured(env)) return null;
  return validateCostReview((await load()).default);
}
