import type { NativeSale, BusinessPeriod } from './bloques';

export const MEETING_POLICY = '2026-12-06.victor-installations-invoice-month-open-period-v1';
/** Public, dated business declaration; NOT inferred from MAX(invoice.date), zero revenue or today's clock.
 * Replaced only by a later reviewed declaration. OPEN does not certify other months' fiscal closure. */
export const OPEN_PERIODS = {
  '2026-12': { state: 'ABIERTO' as const, asOf: '2026-12-06', reasonCode: 'DRAXTON_EMISSIONS_PENDING' as const,
    reason: 'Corte 06/12/2026: faltan emisiones recurrentes Draxton de diciembre. Costes disponibles informativos; resultado mensual no cerrado.',
    evidence: MEETING_POLICY },
};
export type BusinessPeriodState = { state: 'ABIERTO' | 'ACUMULADO_CERRADO'; asOf: string; reasonCode: 'DRAXTON_EMISSIONS_PENDING' | 'OPEN_PERIODS_EXCLUDED'; reason: string; evidence: string };
const reviewed = [
  { ispId: 51196, number: 'DRAX26/11', date: '2026-02-20', base: 19979.26, total: 24174.90, project: "PCL26-00788 · Lleida · Instalación AP's Wifi" },
  { ispId: 51950, number: 'DRAX26/18', date: '2026-04-07', base: 19979.26, total: 24174.90, project: "PCL26-00788 · Lleida · Instalación AP's Wifi" },
  { ispId: 52371, number: 'DRAX26/44', date: '2026-05-28', base: 5421.50, total: 6560.02, project: 'Ultima Milla Fonolleres' },
  { ispId: 53140, number: 'DRAX26/70', date: '2026-07-25', base: 4227.35, total: 5115.09, project: 'Equipamiento Wifi Industrial Planta Atxondo' },
] as const;
const legalName = 'DRAXTON EUROPE & ASIA S.L.U.';
const numeric = (v: unknown) => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v)) ? Number(v) : null;
export function meetingInstallation(sale: NativeSale) {
  if (sale.identityConflict || sale.series !== 'DRAX' || sale.idCliente !== 1912 || sale.clientName !== legalName) return undefined;
  // The native ISP ID is mandatory, never a local PK or matching document number.
  const r = reviewed.find(r => r.ispId === Number(sale.ispId) && r.number === sale.number && r.date === sale.date
    && r.base === numeric(sale.base) && r.total === numeric(sale.total));
  if (r && [52371,53140].includes(r.ispId) && !sale.projectId) return undefined;
  return r ? { subgroup: `Instalaciones Draxton · ${r.project}`, note: `${MEETING_POLICY}: evidencia ISP/revisión Víctor 06/12; proyecto no cuota mensual. ID ISP ${r.ispId}, fecha, BASE, total e identidad exactos. Una sola cabecera; no suma el presupuesto del proyecto.`, marginPct: 8 } : undefined;
}
export function applyOpenPeriod(period: BusinessPeriod): void {
  const declaration = OPEN_PERIODS[period.month as keyof typeof OPEN_PERIODS];
  if (!declaration) return;
  period.periodState = { ...declaration };
  for (const row of [period.blocks.find(b => b.id === 'DRAXTON_RECURRENTE')!, period.total]) {
    row.margin = null; row.marginPct = null; row.afterPersonal = null; row.afterPersonalMarginPct = null;
    row.status = 'PENDIENTE'; row.provisional = true; row.incomeCoverageComplete = false;
    row.notes.push(`ABIERTO · ${declaration.reason} (${declaration.evidence})`);
  }
}

export type MirrorRow = { issued_id: string; isp_id: unknown; number: string; series: string; date: string; base: unknown; total: unknown; client_name: string; nif?: string | null; project_id?: string | null; state?: string | null; native_fk?: number | null };
const nif = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const name = (v: unknown) => String(v ?? '').toUpperCase().trim().replace(/\s+/g, ' ');
/** RO enrichment only. Does not add a sale, repair an FK or lift an existing quarantine.
 * Same external ID must have exactly one native and one issued candidate, globally in census.
 * Null totals/IDs, customer conflict and duplicate mirrors fail closed. /24 is deliberately not repaired. */
export function recoverNativeMirrorProjects<T extends { native_id: number; isp_gestion_id: unknown; issued_id?: string | null; number: string; series: string; date: string; base: unknown; total: unknown; client_name: string; nif?: string | null; identity_conflict?: boolean; project_id?: string | null }>(native: T[], mirrors: MirrorRow[]): T[] {
  return native.map(row => {
    if (row.issued_id || row.number === 'DRAX26/24' || row.identity_conflict) return row;
    const id = String(row.isp_gestion_id ?? '');
    if (!/^[1-9]\d*$/.test(id)) return row;
    const candidates = mirrors.filter(m => String(m.isp_id) === id);
    if (!candidates.length) return row;
    if (candidates.length !== 1 || native.filter(n => String(n.isp_gestion_id) === id).length !== 1) return { ...row, identity_conflict: true };
    const m = candidates[0], a = nif(row.nif), b = nif(m.nif);
    const customer = a && b ? a === b : !!name(row.client_name) && name(row.client_name) === name(m.client_name);
    const valid = !m.native_fk && m.number === row.number && m.series === row.series && m.date === row.date && customer
      && numeric(row.base) !== null && numeric(row.total) !== null && numeric(m.base) === numeric(row.base) && numeric(m.total) === numeric(row.total);
    return valid ? { ...row, issued_id: m.issued_id, project_id: m.project_id, state: m.state,
      recovered_mirror: `${MEETING_POLICY}: IDISP+numero+serie+fecha+base+total+identidad; espejo unico; enriquecimiento RO sin nueva venta` }
      : { ...row, identity_conflict: true };
  });
}
