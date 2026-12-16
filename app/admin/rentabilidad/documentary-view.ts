export type DocumentaryStructureLine = {
  key: string; provider: string; month: string; amountCents: string; state: 'REAL' | 'ESTIMADO';
  label: string; invoiceNumber: string | null; sourceMonth: string; description: string;
};
export type DocumentaryStructureAmounts = { amountCents: string; knownCents: string; estimatedCents: string; pending?: boolean };
export type DocumentaryStructureView = {
  version: 'DOCUMENTARY_ATTRIBUTION_STAGING_V1'; label: string; scope: 'documentary-providers';
  noClientProductAllocation: true; lines: DocumentaryStructureLine[];
  monthly: Record<string, DocumentaryStructureAmounts>; yearly: DocumentaryStructureAmounts; closedThrough: string | null;
};
export type DocumentaryPendingLine = {
  key: string; provider: string; month: string; product: string; label: string;
  amountCents: string; description: string;
};
export type DocumentaryPresentation = { structure: DocumentaryStructureView; pending: string[]; pendingLines?: DocumentaryPendingLine[] };
const row = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const month = (value: unknown): value is string => typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
const cents = (value: unknown): value is string => typeof value === 'string' && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value));
function amounts(value: unknown): DocumentaryStructureAmounts | null {
  const r = row(value);
  if (!r || !cents(r.amountCents) || !cents(r.knownCents) || !cents(r.estimatedCents)
    || BigInt(r.knownCents) + BigInt(r.estimatedCents) !== BigInt(r.amountCents)
    || r.pending !== undefined && typeof r.pending !== 'boolean') return null;
  return { amountCents: r.amountCents, knownCents: r.knownCents, estimatedCents: r.estimatedCents,
    ...(typeof r.pending === 'boolean' ? { pending: r.pending } : {}) };
}
/** Public fields only. This decoder never reconstructs costs or accepts an unknown amount as zero. */
export function documentaryPresentation(structure: unknown, attribution?: unknown): DocumentaryPresentation | null {
  const s = row(structure), a = row(attribution);
  if (!s || s.version !== 'DOCUMENTARY_ATTRIBUTION_STAGING_V1' || s.scope !== 'documentary-providers'
    || s.noClientProductAllocation !== true || typeof s.label !== 'string' || !Array.isArray(s.lines)
    || s.closedThrough !== null && !month(s.closedThrough)) return null;
  const yearly = amounts(s.yearly), sourceMonths = row(s.monthly);
  if (!yearly || !sourceMonths) return null;
  const monthly: Record<string, DocumentaryStructureAmounts> = {};
  for (const [key, value] of Object.entries(sourceMonths)) {
    const parsed = amounts(value);
    if (!month(key) || !parsed) return null;
    monthly[key] = parsed;
  }
  const lines: DocumentaryStructureLine[] = [], keys = new Set<string>();
  for (const value of s.lines) {
    const l = row(value);
    if (!l || typeof l.key !== 'string' || !l.key || keys.has(l.key) || typeof l.provider !== 'string'
      || !month(l.month) || !cents(l.amountCents) || l.state !== 'REAL' && l.state !== 'ESTIMADO'
      || typeof l.label !== 'string' || l.invoiceNumber !== null && typeof l.invoiceNumber !== 'string'
      || !month(l.sourceMonth) || typeof l.description !== 'string') return null;
    keys.add(l.key);
    lines.push({ key: l.key, provider: l.provider, month: l.month, amountCents: l.amountCents,
      state: l.state === 'REAL' ? 'REAL' : 'ESTIMADO', label: l.label,
      invoiceNumber: typeof l.invoiceNumber === 'string' ? l.invoiceNumber : null,
      sourceMonth: l.sourceMonth, description: l.description });
  }
  const pending = a && Array.isArray(a.pending) && a.pending.every(v => typeof v === 'string') ? [...new Set(a.pending)] as string[] : [];
  const pendingLines: DocumentaryPendingLine[] = [], pendingKeys = new Set<string>();
  if (a?.pendingLines !== undefined) {
    if (!Array.isArray(a.pendingLines)) return null;
    for (const value of a.pendingLines) {
      const l = row(value);
      if (!l || typeof l.key !== 'string' || !l.key || pendingKeys.has(l.key) || !month(l.month)
        || typeof l.provider !== 'string' || typeof l.product !== 'string' || typeof l.label !== 'string'
        || typeof l.description !== 'string' || !cents(l.amountCents) || l.state !== 'REAL'
        || l.scope !== 'carrier_recipient_pending') return null;
      pendingKeys.add(l.key);
      pendingLines.push({ key: l.key, provider: l.provider, month: l.month, product: l.product,
        label: l.label, amountCents: l.amountCents, description: l.description });
    }
  }
  return { structure: { version: 'DOCUMENTARY_ATTRIBUTION_STAGING_V1', label: s.label, scope: 'documentary-providers',
    noClientProductAllocation: true, lines, monthly, yearly,
    closedThrough: month(s.closedThrough) ? s.closedThrough : null }, pending,
    ...(a?.pendingLines !== undefined ? { pendingLines } : {}) };
}
