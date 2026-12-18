import { evaluateMonthlyCostMonth, type CostServiceMonth2026, type MonthlyCostDocument, type MonthlyCostLine, type MonthlyCostMaterial, type MonthlyCostScope } from './monthly-cost-rules';
import type { InvoiceMatrixRow } from './invoice-types';

export interface MatrixCostRequirement {
  provider_key: string; id: string; version: number; due_months: number[];
  estimated_cents: string | null; estimate_basis: string | null;
}
export interface MatrixCostEvidence extends MonthlyCostScope {
  id: string; serviceMonth: string; amountCents: string | null;
  /** Already checked by the native coverage/publication/integration reader. */
  real: boolean;
  lines: Array<{ amountCents: string | null }>;
}
const scopeFor = (provider: string): MonthlyCostScope => ({ provider, source: 'facturas_recibidas:IO', component: 'INVOICE_TOTAL', currency: 'EUR' });
const same = (a: MonthlyCostScope, b: MonthlyCostScope) => a.provider === b.provider && a.source === b.source && a.component === b.component && a.currency === b.currency;
const euro = (cents: string | null) => {
  if (cents === null) return 'importe no disponible';
  const n = BigInt(cents), abs = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? '-' : ''}${abs / BigInt(100)},${String(abs % BigInt(100)).padStart(2, '0')} €`;
};

/** Existing persistence describes a provider-level net EUR invoice total only.
 * No invented component contracts, assignments or recurring annualZoom pool.
 * Display-only: REAL authority remains the native reader, not this adapter.
 * Other years retain the persisted calendar/amount: the engine supports 2026.
 */
export function applyInvoiceMonthlyCosts(rows: InvoiceMatrixRow[], requirements: MatrixCostRequirement[], evidence: MatrixCostEvidence[]): void {
  const materials: MonthlyCostMaterial[] = [];
  for (const [index, row] of rows.entries()) {
    const documents = evidence.filter(d => d.provider === row.providerKey && d.serviceMonth === row.serviceMonth);
    if (!documents.length) continue;
    const { provider, source, component, currency } = documents[0], scope = { provider, source, component, currency };
    // ALL active documents, not just the safe subset, constitute this month.
    materials.push({ ...scope, id: `matrix:${index}`, serviceMonth: row.serviceMonth,
      expectedDocumentsCovered: row.status === 'REAL' && documents.every(d => d.real && same(d, scope)),
      documents: documents.map(d => ({ provider: d.provider, source: d.source, component: d.component, currency: d.currency,
        id: d.id, documentId: d.id, serviceMonth: d.serviceMonth, status: d.real ? 'VALIDADA' : 'PENDIENTE', amountCents: d.amountCents } satisfies MonthlyCostDocument)) });
  }
  for (const row of rows) {
    if (!row.serviceMonth.startsWith('2026-')) continue;
    const genericScope = scopeFor(row.providerKey), requirement = requirements.find(r => r.provider_key === row.providerKey);
    const due = !!requirement?.due_months.includes(Number(row.serviceMonth.slice(5)));
    const own = evidence.filter(d => d.provider === row.providerKey && d.serviceMonth === row.serviceMonth);
    // A distinct component may display its own current REAL document, but its
    // amount never becomes the provider's generic monthly estimate thereafter.
    const exactCurrent = row.status === 'REAL' && own.length > 0 && own.every(d => same(d, own[0]));
    const scope: MonthlyCostScope = exactCurrent ? { provider: own[0].provider, source: own[0].source, component: own[0].component, currency: own[0].currency } : genericScope;
    const lines: MonthlyCostLine[] = own.filter(d => same(d, scope)).flatMap(d => d.lines.map((line, index) => ({ ...scope,
      lineId: `${d.id}:${index}`, serviceMonth: row.serviceMonth, amountCents: line.amountCents })));
    const result = evaluateMonthlyCostMonth({ serviceMonth: row.serviceMonth as CostServiceMonth2026, scope,
      // The persisted version is the only rule authority. A non-generic REAL
      // scope has a documentary gate only: no invented contract amount.
      rules: requirement && (due || row.status === 'REAL') ? [{ ...scope, ruleId: requirement.id, version: String(requirement.version),
        reference: `rentabilidad_invoice_requirements:${requirement.id}@${requirement.version}`,
        effectiveFrom: '2026-01', effectiveThrough: '2026-12', coveredLineIds: [],
        contractAmountCents: due && same(scope, genericScope) ? requirement.estimated_cents : null }] : [],
      materials, lines });
    row.estimatedAmountCents = due || row.status === 'REAL' ? result.amountCents : null;
    row.estimateBasis = result.sourceKind === 'LAST_VALID_INVOICE' ? 'ULTIMA_CUOTA_CONOCIDA_SERVICIO_ANTERIOR'
      : result.sourceKind === 'INVOICE' ? null : due ? requirement?.estimate_basis ?? null : null;
    if (row.providerKey === 'VAN' && due && row.serviceMonth >= '2026-08' && row.status !== 'REAL') {
      row.estimatedAmountCents = row.serviceMonth === '2026-12' ? '55413' : '55417';
      row.estimateBasis = 'DECLARACION_USUARIO_6650_EUR_ANUAL_DESDE_AGOSTO; reparto anual centimos: ene-nov 55417, dic 55413';
    }
    const notices: string[] = row.notice ? [row.notice] : [];
    if (row.status !== 'REAL' || result.basis !== 'REAL') {
      for (const document of own) notices.push(`Coste conocido pendiente: ${euro(document.amountCents)} (no se suma a la estimación).`);
    }
    // Requirements persist no coveredLineIds/assignments. Keep observed lines
    // under review rather than inventing client/structure attribution.
    for (const line of result.pendingLineAmounts) notices.push(`${line.notice ?? 'Asignación pendiente'}: ${euro(line.amountCents)} (sin reparto automático).`);
    row.notice = [...new Set(notices)].join(' ');
  }
}
