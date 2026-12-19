'use client';
import type { DraxtonFinancialCost } from '@/lib/rentabilidad/draxton-financial-cost-reader';
const money = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? 'Pendiente de liquidación' : `${n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
export default function DraxtonFinancialCostPanel({ cost, month }: { cost?: DraxtonFinancialCost | null; month: string }) {
  if (!cost) return null;
  const complete = cost.status === 'DOCUMENTAL' && cost.additiveCostExVat !== null;
  return <section aria-label="Gasto financiero de confirming Draxton" style={{ marginTop: 20 }}>
    <h3>Gasto financiero de confirming</h3>
    <p className="help">Intereses y comisión corresponden a la fecha de liquidación y se incluyen una sola vez en el coste de Draxton. El IVA de comisión se muestra separado del margen sin IVA.</p>
    <div className="row" style={{ flexWrap: 'wrap', gap: 20 }}>
      <span>Intereses: <b>{money(cost.interest)}</b></span>
      <span>Comisión: <b>{money(cost.commission)}</b></span>
      <span>IVA de comisión: <b>{money(cost.commissionVat)}</b></span>
    </div>
    <p className="small">{complete ? <>Coste financiero sin IVA: <b>{money(cost.costExVat)}</b>.</> : <>Falta completar la liquidación de confirming de este mes. Los importes desconocidos no son cero.</>} Desembolso documentado con IVA: <b>{money(cost.supportedOutlayIncludingVat)}</b>.</p>
    <p className="small muted">El nominal cobrado y el neto bancario no son gastos. No se calcula un coste supuesto del 4 % ni se presupone la deducibilidad del IVA.</p>
    <details className="small"><summary>Detalle de liquidaciones</summary>
      <div className="tablewrap"><table aria-label="Gastos por liquidación Draxton"><thead><tr><th>Fecha de liquidación</th><th>Intereses</th><th>Comisión</th><th>IVA de comisión</th><th>Estado</th></tr></thead><tbody>{cost.rows.map(row => <tr key={row.id}><td>{row.date ?? 'Sin fecha acreditada'}</td><td>{money(row.interestCents === null ? null : row.interestCents / 100)}</td><td>{money(row.commissionCents === null ? null : row.commissionCents / 100)}</td><td>{money(row.commissionVatCents === null ? null : row.commissionVatCents / 100)}</td><td>{row.blockers.length ? 'Por revisar; no añadido como coste completo' : 'Documentado'}</td></tr>)}</tbody></table></div>
    </details>
    <a className="small" href={`/admin/clientes/ggcc/draxton/finanzas?anio=${encodeURIComponent(month.slice(0, 4))}`}>Ver facturas cobradas y adjuntar liquidación</a>
  </section>;
}
