import type { DraxtonMonthlyCost } from './draxton-coste-mensual';

export const BUSINESS_BLOCK_MONTHLY_COSTS_VERSION = '2026-12-05.monthly-contracts-public-v1';
export type PublicBusinessMonthlyCost = {
  cost: number | null; knownCost: number; complete: boolean;
  includesInternetDraxton: false; includesCommercialCommission: true;
  includesSharedPersonalPool: false;
  state: 'ESTIMADO' | 'PENDIENTE'; sourceHash: string;
};
/** Closed aggregate projection. Direct staff assigned to GGCC is already within
 * the module's total. Shared IO/Internet pool is not; it is allocated once later.
 * No staff identities, payroll records, per-person amounts or arbitrary keys. */
export function projectBusinessMonthlyCosts(input: Readonly<Record<string, DraxtonMonthlyCost>> | undefined, productsByMonth: Readonly<Record<string, readonly any[]>> = {}): Record<string, PublicBusinessMonthlyCost> {
  const result: Record<string, PublicBusinessMonthlyCost> = {};
  for (const [month, row] of Object.entries(input ?? {})) {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month) || !row || !/^[a-f0-9]{64}$/.test(row.sourceHash)) continue;
    const amount = row.externalCost;
    const commission = row.commercialCommission;
    const canonical = (productsByMonth[month] ?? []).filter(p => p.product === 'Draxton telecomunicaciones').flatMap(p => p.sources ?? [])
      .filter(s => String(s.provider ?? '').trim().toLowerCase() === 'empresa consultora');
    const validCommission = commission?.state === 'ESTIMADO' && typeof commission.internetAmount === 'number'
      && Number.isFinite(commission.internetAmount) && commission.internetAmount >= 0
      && typeof commission.externalAmount === 'number' && Number.isFinite(commission.externalAmount) && commission.externalAmount >= 0
      && typeof amount === 'number' && commission.externalAmount <= amount
      && canonical.every(s => typeof s.source === 'string' && typeof s.amount === 'number' && Number.isFinite(s.amount) && ['REAL', 'ESTIMADO'].includes(s.status))
      && new Set(canonical.map(s => s.source)).size === canonical.length;
    // Same native consolidation rule: external consultant already inside externalCost.
    // Add Internet consultant only when absent from the Internet product's source list.
    const commissionAddon = validCommission && !canonical.length ? commission.internetAmount! : 0;
    const valid = typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && Number.isSafeInteger(Math.round(amount * 100)) && validCommission;
    result[month] = {
      cost: valid ? Math.round((amount! + commissionAddon) * 100) / 100 : null, knownCost: 0, complete: valid,
      includesInternetDraxton: false, includesCommercialCommission: true,
      includesSharedPersonalPool: false, state: valid ? 'ESTIMADO' : 'PENDIENTE', sourceHash: row.sourceHash,
    };
  }
  return result;
}
