import type { Mode, Report, Row } from './view-model';
import { selectionPresentation } from './contract-selection';

/** Additive public UI metadata. Amounts are exact server cents, never weights or POST input. */
export type ReconciliationDestination = {
  recipientKey: string; clientCodes: string[]; contractCode: string;
  provenanceContractCodes: string[]; groupKey?: string; groupName?: string;
  amountCents: string; adjustmentCents?: string; role?: 'principal' | 'provenance';
};
export type ReconciliationGroup = Row & {
  groupKey: string; groupName: string; clientCodes: string[];
  contractCodes?: string[]; costSources?: Row[];
};
export function reconciliationCents(value: unknown): string {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return 'pendiente';
  const n = BigInt(value), a = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? '−' : ''}${(a / BigInt(100)).toLocaleString('es-ES')},${String(a % BigInt(100)).padStart(2, '0')} €`;
}
export function reconciliationDestinations(row: Row): ReconciliationDestination[] {
  const metadata = row.reconciliation;
  const candidates = Array.isArray(row.destinations) ? row.destinations : Array.isArray(metadata?.destinations) ? metadata.destinations : Array.isArray(row.shares) ? row.shares : Array.isArray(metadata?.shares) ? metadata.shares : [];
  return candidates.filter((d: Row) => d && typeof (d.recipientKey ?? d.logicalKey) === 'string' && typeof d.contractCode === 'string' && Array.isArray(d.clientCodes) && Array.isArray(d.provenanceContractCodes))
    .map((d: Row) => ({ ...d, recipientKey: d.recipientKey ?? d.logicalKey, adjustmentCents: d.adjustmentCents ?? d.residualCents }));
}
export function ReconciliationSourceNote({ row, contractCode }: { row: Row; contractCode?: string }) {
  const direct = reconciliationDestinations(row);
  const destinations = direct.length ? direct : (Array.isArray(row.costSources) ? row.costSources : []).flatMap(reconciliationDestinations);
  const context = row.testContext ?? row.reconciliation?.testContext;
  const source = row.sourceContext ?? row.reconciliation?.sourceContext ?? (context ? `declarado ${String(context.declaredBy)} · autorizado ${String(context.authorizedAt)}` : null);
  if (!destinations.length && !source) return null;
  return <div className="small muted reconciliation-source-note">
    {source && <div>Fuente: {String(source)}{context ? ' · declaración de ensayo; no acredita factura documental' : ' · procedencia publicada, sin segunda suma'}.</div>}
    {destinations.map((d, i) => {
      const provenance = d.role === 'provenance' || contractCode && d.contractCode !== contractCode;
      return <div key={`${d.recipientKey}-${i}`}>
        {d.groupKey ? `${d.groupName || d.groupKey} · membresía explícita: ${d.clientCodes.join(', ')}` : `Cliente: ${d.clientCodes.join(', ')}`}
        <div>Principal: <code>{d.contractCode}</code> · {provenance ? 'sólo procedencia aquí; coste imputado al principal, no sumar de nuevo' : `coste asignado ${reconciliationCents(d.amountCents)}`}</div>
        {d.provenanceContractCodes.length > 0 && <div>Procedencia: {d.provenanceContractCodes.join(', ')} · referencias, sin peso adicional</div>}
        {d.adjustmentCents && d.adjustmentCents !== '0' && <div>Ajuste de céntimo: {reconciliationCents(d.adjustmentCents)}</div>}
      </div>;
    })}
  </div>;
}

/** Group display only uses explicit, non-overlapping server membership and server metrics.
 * Original clients remain in reconciliationMembers; no merge of legal identities or invoices. */
export function reconciliationDisplayClients(report: Report, clients: Row[], mode: Mode): Row[] {
  if (mode !== 'real') return clients;
  const destinations = report.reconciliationLogicalDestinations ?? report.controls?.reconciliation?.logicalDestinations ?? [];
  const derived = new Map<string, ReconciliationGroup>();
  const conflicts = new Set<string>();
  for (const d of Array.isArray(destinations) ? destinations : []) {
    if (!d.groupKey || !Array.isArray(d.clientCodes)) continue;
    const previous = derived.get(d.groupKey), members = [...d.clientCodes].sort().join('|');
    if (previous && [...previous.clientCodes].sort().join('|') !== members) conflicts.add(d.groupKey);
    derived.set(d.groupKey, { ...(previous ?? d), groupKey: d.groupKey, groupName: d.groupName || d.groupKey, clientCodes: d.clientCodes,
      reconciliation: { destinations: [...(previous?.reconciliation?.destinations ?? []), { ...d, recipientKey: d.recipientKey ?? d.logicalKey }] } });
  }
  const serverGroups = report.controls?.grouping?.groups;
  const candidates = Array.isArray(report.reconciliationGroups) ? report.reconciliationGroups : Array.isArray(serverGroups) ? serverGroups.map((g: Row) => ({ ...g, groupKey: g.key, groupName: g.name, reconciliation: derived.get(g.key)?.reconciliation })) : [...derived.values()].filter(g => !conflicts.has(g.groupKey));
  const groups: ReconciliationGroup[] = candidates.filter((g: ReconciliationGroup) => g && typeof g.groupKey === 'string' && typeof g.groupName === 'string' && Array.isArray(g.clientCodes) && g.clientCodes.length > 0);
  const counts = new Map<string, number>();
  for (const group of groups) for (const code of new Set(group.clientCodes)) counts.set(code, (counts.get(code) ?? 0) + 1);
  const valid = groups.filter(g => new Set(g.clientCodes).size === g.clientCodes.length && g.clientCodes.every(code => counts.get(code) === 1));
  const consumed = new Set<string>(), logical: Row[] = [];
  for (const group of valid) {
    const members = clients.filter(c => group.clientCodes.includes(String(c.clientCode)));
    if (!members.length) continue;
    const contracts = members.flatMap(c => Array.isArray(c.contracts) ? c.contracts : []);
    if (new Set(contracts.map(k => String(k.contractCode))).size !== contracts.length) continue;
    members.forEach(c => consumed.add(String(c.clientCode)));
    const destinations = reconciliationDestinations(group);
    const displayContracts = contracts.map(k => {
      const own = destinations.filter(d => d.contractCode === String(k.contractCode) || d.provenanceContractCodes.includes(String(k.contractCode)));
      return own.length ? { ...k, reconciliation: { ...k.reconciliation, destinations: own.map(d => ({ ...d, role: d.contractCode === String(k.contractCode) ? 'principal' : 'provenance' })) } } : k;
    });
    const totals = selectionPresentation(contracts, mode);
    logical.push({ ...group, income: totals.income, rawIncome: totals.income, cost: totals.costReal, rawCost: totals.costReal,
      knownIncome: totals.knownIncome, knownCost: totals.knownCost, costReal: totals.costReal,
      estimatedCost: totals.costEst, rawEstimatedCost: totals.costEst, margin: totals.margin, marginPct: totals.marginPct,
      incomePending: totals.incomePending > 0, costPending: totals.pendingCosts > 0,
      pendingCost: totals.pendingCosts > 0, marginIncome: totals.marginBasis,
      clientCode: `reconciliation-group:${group.groupKey}`, clientName: group.groupName,
      contracts: displayContracts, reconciliationMembers: members, reconciliationLogicalGroup: true });
  }
  return logical.length ? [...clients.filter(c => !consumed.has(String(c.clientCode))), ...logical] : clients;
}
export function ReconciliationGroupMembers({ client }: { client: Row }) {
  return client.reconciliationLogicalGroup ? <div className="small muted">Grupo lógico · una fila, sin segunda suma. Miembros: {(client.reconciliationMembers ?? []).map((c: Row) => `${String(c.clientName)} (${String(c.clientCode)})`).join(' · ')}. Las identidades originales se conservan.</div> : null;
}
