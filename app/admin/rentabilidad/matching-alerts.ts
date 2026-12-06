import { pr18DetailsEnabled, zoomCustomerInvoicesForMonth } from './io-model';
import { array, type Report } from './view-model';

export type MatchingAlertRow = {
  key: string; customer: string; document: string; month: string;
  kind: 'Venta sin coste' | 'Coste sin venta' | 'Coste pendiente';
  amount: number | null; amountBasis: 'Venta' | 'Compra' | 'Ingreso excluido del margen';
  suggestion: string;
};
export type MatchingAlerts = { year: string; closedThrough: string | null; rows: MatchingAlertRow[] };
const known = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Presentation only: never match, allocate or recompute margins here. Read the
 * same year/month invoice DTO used by Por producto, including cached PR18 reports.
 * An explicit [] in the selected month's DTO is authoritative. No stored alert
 * acknowledgements or hard-coded amounts: resolved native assignments disappear. */
export function matchingAlertsOf(report: Report): MatchingAlerts | null {
  if (!pr18DetailsEnabled(report) || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(report.period)) return null;
  const year = report.period.slice(0, 4), rows: MatchingAlertRow[] = [], seen = new Set<string>();
  const add = (row: MatchingAlertRow) => { if (!seen.has(row.key)) { seen.add(row.key); rows.push(row); } };
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  for (const month of months) for (const allocation of zoomCustomerInvoicesForMonth(report, month)) {
    if (allocation.sale && allocation.cost === null) {
      const bme = year === '2026' && allocation.sale.number === 'ZOOM26/9';
      add({ key: `zoom-sale:${allocation.sale.id}`, customer: allocation.customer ?? 'Cliente final pendiente',
        document: allocation.sale.number, month: allocation.sale.month, kind: 'Venta sin coste',
        amount: known(allocation.income), amountBasis: 'Venta',
        suggestion: bme
          ? 'Renovación efectiva el 22/12/2026. Cuando llegue la factura de West Telco, casarla con esta venta e imputar el coste íntegro a octubre, sin mensualizar.'
          : 'Localizar la factura de West Telco del cliente final y casarla con esta venta. Imputar el coste íntegro al mes de la venta, sin mensualizar; mientras tanto, fuera del margen.' });
    } else if (!allocation.sale) for (const purchase of allocation.purchases) {
      const rooms = allocation.alerts.includes('ZOOM_ROOMS_EXPANSION_NO_SALE');
      add({ key: `zoom-purchase:${purchase.sourceId}`, customer: allocation.customer ?? 'Cliente final pendiente de identificar',
        document: `West Telco ${purchase.number ?? '(sin número)'}`, month: purchase.originalMonth, kind: 'Coste sin venta',
        amount: known(purchase.cost), amountBasis: 'Compra',
        suggestion: rooms
          ? 'Ampliación Zoom Rooms pagada el 16/09/2026, sin factura de venta. Localizar o revisar la venta de IO de esta ampliación; no usar la renovación anterior de PSC.'
          : 'Localizar o revisar la factura de venta de IO del cliente final. Hasta que exista un casado inequívoco, conservar la compra en su mes de origen, sin atribuirle margen.' });
    }
  }
  const ytd = report.businessBlocks?.ytd, closed = ytd?.closedThrough;
  const closedThrough = typeof closed === 'string' && months.includes(closed) ? closed : null;
  const it = Array.isArray(ytd?.blocks) ? ytd.blocks.find((b: { id?: string }) => b.id === 'IT_EXTERNO') : ytd?.blocks?.IT_EXTERNO;
  const excluded = known(it?.excludedMarginIncome);
  if (it && (excluded !== null && excluded !== 0 || excluded === null && it.cost === null)) {
    add({ key: `it-pending:${year}`, customer: 'IT fuera de Draxton', document: 'Acumulado cerrado',
      month: closedThrough ? `${year}-01 – ${closedThrough}` : 'Período cerrado pendiente de identificar',
      kind: 'Coste pendiente', amount: excluded, amountBasis: 'Ingreso excluido del margen',
      suggestion: 'Acreditar e imputar los costes y las horas pendientes de IT fuera de Draxton. El ingreso conserva su peso, pero queda fuera del margen hasta disponer del coste; no se interpreta como coste cero.' });
  }
  return { year, closedThrough, rows };
}
