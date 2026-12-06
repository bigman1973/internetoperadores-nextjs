import type { Report } from './view-model';
import { matchingAlertsOf } from './matching-alerts';

const euro = (value: number | null) => value === null ? '—' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: true }).format(value);
const monthLabel = (value: string) => value.split(' – ').map(month => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month)
  ? new Intl.DateTimeFormat('es-ES', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
  : month).join(' – ');

/** The native details disclosure works without scripts, auth changes or a write
 * action. initialOpen is also used by the real-component offline render tests. */
export default function UnmatchedSalesCosts({ report, initialOpen = false }: { report: Report; initialOpen?: boolean }) {
  const data = matchingAlertsOf(report);
  if (!data) return null;
  return <details open={initialOpen} aria-label="Ventas y costes sin casar" style={{ marginBottom: 14 }}>
    <summary className="alert" style={{ cursor: 'pointer', listStyle: 'none' }}>
      <span className="n">{data.rows.length}</span>
      <span><span className="t">Ventas y costes sin casar</span><span className="w" style={{ display: 'block' }}>
        Zoom: pendientes de todos los meses de {data.year}. IT: acumulado cerrado{data.closedThrough ? ` hasta ${monthLabel(data.closedThrough)}` : ' no identificado'}. Se retiran al resolverse en la fuente de cálculo.
      </span></span>
      <span className="btn small">Ver alertas</span>
    </summary>
    <div style={{ marginTop: 10 }}>
      <p className="help">Solo consulta y acciones sugeridas; no confirma vínculos ni modifica ISP. Los importes son bases de venta, compra o ingreso excluido, según cada fila: no se suman entre sí. Una revisión contable pendiente no equivale a un casado pendiente.</p>
      <div className="tablewrap"><table aria-label="Detalle de ventas y costes sin casar">
        <thead><tr><th>Cliente / bloque</th><th>Documento</th><th>Mes</th><th className="n">Importe base</th><th>Pendiente</th><th>Acción sugerida</th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.key}>
          <td style={{ minWidth: 145, whiteSpace: 'normal' }}>{row.customer}</td>
          <td style={{ minWidth: 115, whiteSpace: 'normal' }}>{row.document}</td>
          <td style={{ minWidth: 85 }}>{monthLabel(row.month)}</td>
          <td className="n">{euro(row.amount)}<div className="small muted" style={{ whiteSpace: 'normal' }}>{row.amountBasis}</div></td>
          <td style={{ minWidth: 100, whiteSpace: 'normal' }}>{row.kind}{row.amountBasis === 'Ingreso excluido del margen' && <div className="small muted">Fuera del margen</div>}</td>
          <td className="small" style={{ minWidth: 280, maxWidth: 430, whiteSpace: 'normal' }}>{row.suggestion}</td>
        </tr>)}{!data.rows.length && <tr><td colSpan={6} className="empty">Sin ventas ni costes pendientes de casar en los datos del informe.</td></tr>}</tbody>
      </table></div>
    </div>
  </details>;
}
