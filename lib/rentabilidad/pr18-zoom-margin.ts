import type { NativeSale } from './bloques';
import { PR18_ZOOM_POLICY, type ZoomMonthCosts } from './pr18-zoom';

/** Partial margin coverage, not a new sale/cost or an estimation. Missing purchase
 * stays null by customer. Keep its signed income/weight in the ledger, but do not
 * count it as profit merely because another customer's purchase cost is known. */
export function pr18ZoomPendingSaleIncome(costs: Record<string, Partial<ZoomMonthCosts>> | undefined, month: string, sales: readonly NativeSale[]): number | null {
  const row = costs?.[month];
  if (!row || row.policy !== PR18_ZOOM_POLICY || !Array.isArray(row.customerAllocations)) return null;
  const ids = new Set<string>();
  let cents = 0;
  for (const allocation of row.customerAllocations) {
    if (!allocation.sale || allocation.cost !== null) continue;
    const sale = sales.find(s => s.id === allocation.sale!.id && s.number === allocation.sale!.number && s.series === 'ZOOM'
      && s.date.startsWith(month) && !s.identityConflict && !['ANULADA', 'BORRADOR', 'RECHAZADA', 'CANCELADA'].includes(s.state ?? ''));
    if (!sale || allocation.sale.month !== month || allocation.destinationMonth !== month || ids.has(sale.id)) throw Error('PR18_ZOOM_PENDING_SALE_IDENTITY_INVALID');
    ids.add(sale.id);
    if (allocation.income === null) continue;
    const incomeCents = Math.round(allocation.income * 100);
    if (!Number.isFinite(allocation.income) || !Number.isSafeInteger(incomeCents) || Math.abs(allocation.income * 100 - incomeCents) > 0.000001
      || Number(sale.base) !== allocation.income) throw Error('PR18_ZOOM_PENDING_SALE_AMOUNT_INVALID');
    cents += incomeCents;
    if (!Number.isSafeInteger(cents)) throw Error('PR18_ZOOM_PENDING_SALE_AMOUNT_OVERFLOW');
  }
  return cents / 100;
}
