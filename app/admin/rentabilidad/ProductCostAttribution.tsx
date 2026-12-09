import { eur } from '@/components/io-ui/kit';
import { PROPORTIONAL_COST_LABEL, type ProductAttribution } from './product-cost-attribution';

/** Explanatory rows only: never included in the product/client totals. */
export default function ProductCostAttribution({ attribution: a }: { attribution: ProductAttribution }) {
  if (a.redCensus) return <tr className="sub"><td colSpan={8} style={{ whiteSpace: 'normal' }}><p className="small" role="status">
    Red propia · censo al {a.redCensus.cutoff}: <b>{a.redCensus.active} activos</b> · {a.redCensus.pending} por verificar en ISP · {a.redCensus.noIncome} sin ingreso en el mes.
    {' '}Los avisos se superponen y están dentro de activos; no se suman. Saldo proveedor sin contrato fuera del contador.
    {' '}Decisión {a.redCensus.decision}.</p></td></tr>;
  return <>
    <tr className="sub"><td colSpan={8} style={{ whiteSpace: 'normal' }}>
      {a.proportional && <p className="small" role="note"><b>{PROPORTIONAL_COST_LABEL}</b>. El mismo margen % entre clientes viene del peso del ingreso, no de su consumo ni de su factura individual. Que la factura de proveedor sea real no convierte su reparto en coste real del cliente.</p>}
      <p className="small">Detalle explicativo, no aditivo: no cambia el coste del producto, los bloques ni los totales. Coste proveedor conocido: {eur(a.providerCost, 2)} (documentado real: {eur(a.providerReal, 2)}; estimado, no real: {eur(a.providerEstimated, 2)}).</p>
      <p className="small">Coste documentado directo atribuible a contratos: <b>{eur(a.directCost, 2)}</b>. Sólo líneas de factura reales, únicas y conciliadas; nunca una proporción del ingreso. {a.direct.length === 0 && 'Sin atribución documental acreditada; no acredita coste cero de los clientes.'}</p>
      {a.direct.length > 0 && <div className="tablewrap"><table aria-label={`Costes directos documentados ${a.product}`}><thead><tr><th>Cliente / contrato</th><th>Identidad documental</th><th className="n">Coste directo</th></tr></thead><tbody>
        {a.direct.map(d => <tr key={d.source}><td>{d.clientName} · Nº {d.contractCode}</td><td>{d.domain ? `Dominio exacto: ${d.domain}` : 'Enlace documental único del contrato'}</td><td className="n">{eur(d.amount, 2)}</td></tr>)}
      </tbody></table></div>}
    </td></tr>
    <tr className="sub"><td>Coste sin cliente que lo facture</td><td /><td className="n">{a.residual === null ? 'pendiente / no acreditado' : eur(a.residual, 2)}</td><td colSpan={5} className="small" style={{ whiteSpace: 'normal' }}>
      {a.residual === null ? <>Saldo conocido sin atribución acreditada: {eur(a.unattributedBalance, 2)} = coste proveedor − coste documentado directo. No demuestra que no se haya facturado al cliente ni es otro coste a sumar. {a.pendingReason}</>
        : <>Coste proveedor − coste documentado directo, con censo de contratos y líneas conciliados. Saldo documental no asociado; no demuestra impago ni crea un coste adicional.</>}
    </td></tr>
  </>;
}

export function DraxtonGroupCostNote() {
  return <a className="small" href="#draxton" title="Ver costes agregados del grupo, sin reparto supuesto por cliente">coste en bloque Draxton (grupo)</a>;
}
