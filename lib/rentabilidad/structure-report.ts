import { PROVIDERS, type ReconciliationLine, type ReconciliationProvider, type ReconciliationResponse } from './reconciliation-types';
import { reconciliationSharedTargetValid } from './reconciliation-destinations';
import { RentabilidadError } from './types';

export const STRUCTURE_REPORT_VERSION = 'PR25_LFGD_STRUCTURE_V2' as const;
export const STRUCTURE_LABEL = 'Estructura grupo LFGD' as const;
export type StructureState = 'REAL' | 'ESTIMADO' | 'PENDIENTE';
export type StructureReportLine = {
  key: string; provider: ReconciliationProvider; month: string; amountCents: string | null;
  state: StructureState; label: typeof STRUCTURE_LABEL;
  scope: 'internal' | 'no_sale' | 'unassigned' | 'stale' | 'unknown' | 'native_budget';
  invoiceNumber: string | null; invoiceDate: string | null; description: string;
};
export type StructureBudgetPool = {
  key: string; provider: ReconciliationProvider; month: string; lineKeys: string[];
  nativeCents: string; groupCents: string; clientAssignedCents: string;
  state: StructureState; description?: string; unknown?: boolean;
};
export type StructureAmounts = {
  amountCents: string; knownCents: string; estimatedCents: string; pendingCents: string;
  unknownLines: number; pendingLines: number; pending: boolean;
  groupCostCents: string; nativeGroupCostCents: string; clientAssignedCents: string;
  structureCents: string; reconciliationDeltaCents: string;
  providers: Partial<Record<ReconciliationProvider, string>>;
  groupCostReconciliation: { groupCents: string; clientAssignedCents: string; structureCents: string; differenceCents: string };
};
export type StructureReport = {
  version: typeof STRUCTURE_REPORT_VERSION; label: typeof STRUCTURE_LABEL;
  scope: 'four-providers'; providers: ReconciliationProvider[]; closedThrough: string | null;
  lines: StructureReportLine[]; monthly: Record<string, StructureAmounts>; yearly: StructureAmounts;
  noClientProductAllocation: true;
  controls: { monthly: true; yearly: true; lineLevel: true; noClientProductAllocation: true; scope: 'four-providers' };
};
const ZERO = BigInt(0);
const fresh = (): StructureAmounts => ({ amountCents: '0', knownCents: '0', estimatedCents: '0', pendingCents: '0', unknownLines: 0, pendingLines: 0, pending: false,
  groupCostCents: '0', nativeGroupCostCents: '0', clientAssignedCents: '0', structureCents: '0', reconciliationDeltaCents: '0', providers: {},
  groupCostReconciliation: { groupCents: '0', clientAssignedCents: '0', structureCents: '0', differenceCents: '0' } });
const add = (row: StructureAmounts, key: keyof StructureAmounts, value: string) => { (row as any)[key] = (BigInt((row as any)[key]) + BigInt(value)).toString(); };

/** Strictly identical evidence gate to the financial client projection. */
export function hasCurrentAssignment(line: ReconciliationLine): boolean {
  const a = line.assignment;
  return !line.nonAdditive && line.assignable && line.state === 'REAL' && line.amountCents !== null && !!a && !a.stale && a.version >= 0
    && (a.target.kind !== 'shared' || line.provider !== 'ZOOM' && !line.sale && line.allocationStatus !== 'STRUCTURE_PENDING')
    && a.lineKey === line.key && a.sourceHash === line.sourceHash && a.sourceVersion === line.sourceVersion && a.amountCents === line.amountCents;
}
function classify(line: ReconciliationLine, responses: ReconciliationResponse[]): StructureReportLine | null {
  if (line.nonAdditive) return null;
  const kind = line.assignment?.target.kind;
  const valid = hasCurrentAssignment(line) && (kind !== 'shared' || reconciliationSharedTargetValid(line.assignment!.target as any,responses.filter(r=>r.provider===line.provider).flatMap(r=>r.contracts),line.month));
  if (valid && (kind === 'contract' || kind === 'native_sale' || kind === 'shared')) return null;
  const scope = line.amountCents === null ? 'unknown' : !valid ? line.assignment ? 'stale' : 'unassigned' : kind === 'internal' ? 'internal' : 'no_sale';
  return { key: line.key, provider: line.provider, month: line.month, amountCents: line.amountCents,
    state: valid ? 'REAL' : line.state === 'ESTIMADO' && !line.assignment ? 'ESTIMADO' : 'PENDIENTE', scope, label: STRUCTURE_LABEL,
    invoiceNumber: line.invoice.number, invoiceDate: line.invoiceDate, description: line.description };
}
function finish(row: StructureAmounts) {
  row.structureCents = row.amountCents;
  row.pending = row.pendingLines > 0 || row.unknownLines > 0;
  row.groupCostReconciliation = { groupCents: row.groupCostCents, clientAssignedCents: row.clientAssignedCents, structureCents: row.amountCents,
    differenceCents: (BigInt(row.groupCostCents) - BigInt(row.clientAssignedCents) - BigInt(row.amountCents)).toString() };
}

/** Read-only metadata. Contextual budgets are the sealed pools, never invoice headers plus their detail. */
export function buildStructureReport(responses: ReconciliationResponse[], year?: string, options: { closedThrough?: string | null; pools?: StructureBudgetPool[] } = {}): StructureReport {
  const all = responses.flatMap(r => r.lines).filter(l => !l.nonAdditive && (!year || l.month.startsWith(`${year}-`)));
  if(new Set(all.map(l=>l.key)).size!==all.length)throw new RentabilidadError('RECONCILIATION_DUPLICATE_LINE',409);
  const lines = all.map(l=>classify(l,responses)).filter((l): l is StructureReportLine => !!l);
  const pools = options.pools?.filter(p => !year || p.month.startsWith(`${year}-`));
  if (pools) for (const pool of pools) {
    const own = lines.filter(l => pool.lineKeys.includes(l.key));
    const detail = own.reduce((sum, l) => sum + BigInt(l.amountCents ?? '0'), ZERO);
    const residual = BigInt(pool.groupCents) - BigInt(pool.clientAssignedCents) - detail;
    if (residual !== ZERO || pool.unknown) lines.push({ key: `structure-budget:${pool.key}`, provider: pool.provider, month: pool.month, amountCents: pool.unknown ? null : residual.toString(),
      state: pool.lineKeys.length ? 'PENDIENTE' : pool.state, scope: 'native_budget', label: STRUCTURE_LABEL, invoiceNumber: null, invoiceDate: null,
      description: pool.description ?? 'Presupuesto nativo pendiente de detalle o asignación; sin reparto a clientes.' });
  }
  lines.sort((a, b) => `${a.month}:${a.provider}:${a.key}`.localeCompare(`${b.month}:${b.provider}:${b.key}`));
  const monthly: StructureReport['monthly'] = {};
  for (const line of lines) {
    const row = monthly[line.month] ??= fresh();
    if (line.amountCents === null) row.unknownLines++;
    else {
      add(row, 'amountCents', line.amountCents);
      add(row, line.state === 'REAL' ? 'knownCents' : line.state === 'ESTIMADO' ? 'estimatedCents' : 'pendingCents', line.amountCents);
      row.providers[line.provider] = (BigInt(row.providers[line.provider] ?? '0') + BigInt(line.amountCents)).toString();
    }
    if (line.state !== 'REAL') row.pendingLines++;
  }
  const census = pools ?? all.map(l => ({ month: l.month, provider: l.provider, groupCents: l.amountCents ?? '0', nativeCents: l.amountCents ?? '0',
    clientAssignedCents: !classify(l,responses) ? l.amountCents! : '0' }));
  for (const pool of census) {
    const row = monthly[pool.month] ??= fresh();
    add(row, 'groupCostCents', pool.groupCents); add(row, 'nativeGroupCostCents', pool.nativeCents); add(row, 'clientAssignedCents', pool.clientAssignedCents);
    add(row, 'reconciliationDeltaCents', (BigInt(pool.groupCents) - BigInt(pool.nativeCents)).toString());
  }
  for (const row of Object.values(monthly)) finish(row);
  const closedThrough = options.closedThrough === undefined ? year ? `${year}-12` : null : options.closedThrough;
  const yearly = fresh();
  for (const [month, row] of Object.entries(monthly)) {
    if (!closedThrough || month > closedThrough) continue;
    for (const key of ['amountCents', 'knownCents', 'estimatedCents', 'pendingCents', 'groupCostCents', 'nativeGroupCostCents', 'clientAssignedCents', 'reconciliationDeltaCents'] as const) add(yearly, key, row[key]);
    yearly.unknownLines += row.unknownLines; yearly.pendingLines += row.pendingLines;
    for (const provider of PROVIDERS) if (row.providers[provider] !== undefined) yearly.providers[provider] = (BigInt(yearly.providers[provider] ?? '0') + BigInt(row.providers[provider]!)).toString();
  }
  finish(yearly);
  return { version: STRUCTURE_REPORT_VERSION, label: STRUCTURE_LABEL, scope: 'four-providers', providers: [...PROVIDERS], closedThrough, lines, monthly, yearly,
    noClientProductAllocation: true, controls: { monthly: true, yearly: true, lineLevel: true, noClientProductAllocation: true, scope: 'four-providers' } };
}
