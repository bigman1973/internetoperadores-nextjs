import type { ZoomCustomerAllocation } from '@/lib/rentabilidad/pr18-zoom';
import { getPr18DraxtonTelecomMonth, type Pr18DraxtonTelecomMonth } from '@/lib/rentabilidad/pr18-draxton-telecom-data';
import type { Pr18DraxtonTelecomSubgroup } from './io-model';

// Same numeric presentation/classes as io-ui, without importing its CSS, fonts or
// client hooks. This module is pure and independently renderToStaticMarkup-safe.
const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—'
  : `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
function Money({ value }: { value: number | null | undefined }) {
  return <>{money(value)}{(value == null || !Number.isFinite(value)) && <div className="small muted">pendiente</div>}</>;
}
const matchLabels: Record<ZoomCustomerAllocation['matchStatus'], string> = {
  MATCHED_EXPLICIT: 'Casado · vínculo explícito aprobado',
  MATCHED_EXACT_CUSTOMER: 'Casado · cliente final exacto / alias aprobado',
  UNMATCHED_PURCHASE: 'Compra sin venta casada · permanece en su mes',
  MISSING_PURCHASE: 'Venta sin coste acreditado',
  INVALID_PURCHASE: 'Compra pendiente de validación',
};
const alertLabels: Record<string, string> = {
  ZOOM_SITGES_NO_SALE: 'Sitges: compra /297 sin venta casada; permanece en su mes de origen.',
  ZOOM_ROOMS_EXPANSION_NO_SALE: 'PSC Rooms: ampliación /569 sin venta casada; permanece en su mes de origen.',
  ZOOM_SALE_COST_PENDING: 'Venta sin compra acreditada: coste y margen pendientes.',
  ZOOM_SALE_INCOME_PENDING: 'Importe de venta pendiente de acreditar.',
  ZOOM_INVALID_PURCHASE: 'Compra no válida para asignar coste: revisar documentación.',
  ZOOM_PURCHASE_ACCOUNTING_REVIEW_PENDING: 'Compra con revisión contable pendiente; el coste es estimado, no real.',
  ZOOM_SALES_NOT_PROVIDED: 'Censo de ventas no disponible: no se ha casado la compra.',
  ZOOM_APPROVED_SALE_MISSING_OR_CHANGED: 'No se ha encontrado la venta aprobada con la misma identidad; revisar el vínculo.',
  ZOOM_AMBIGUOUS_CUSTOMER: 'La compra identifica varios clientes: no se asigna por aproximación.',
  ZOOM_CUSTOMER_NOT_IDENTIFIED: 'Cliente final no identificado de forma exacta.',
  ZOOM_AMBIGUOUS_RENEWAL_SALES: 'Hay varias ventas del cliente: renovación pendiente de identificar.',
  ZOOM_NO_NATIVE_SALE: 'No consta una venta nativa del cliente final.',
  ZOOM_SUPPLIER_COST_COVERAGE_UNKNOWN: 'Cobertura de coste proveedor desconocida; no equivale a coste cero.',
};
const readableAlert = (value: string) => alertLabels[value] ?? value.replace(/_/g, ' ').replace(/^ZOOM\s+/i, 'Zoom · ');
function State({ value }: { value: string }) {
  return <span className={`pill ${value === 'REAL' ? 'ok' : 'mod'}`}>{value}</span>;
}

export function Pr18ZoomDetails({ period, rows }: { period: string; rows: readonly ZoomCustomerAllocation[] }) {
  // Defence in depth: never leak invoices from another selected month.
  const selected = rows.filter(row => row.destinationMonth === period);
  return <section className="panel" aria-labelledby="pr18-zoom-title">
    <h2 id="pr18-zoom-title">Zoom por cliente · {period}</h2>
    <p className="help">Regla aprobada PR18: cliente final exacto o alias explícitamente aprobado. La compra íntegra se lleva una sola vez al mes de la venta, sin mensualizar ni dividir entre 12. No se casa por importes, proximidad de fechas ni similitud de nombres.</p>
    <p className="small" role="note">Desglose por factura/cliente, no asignación a contratos. Sin venta casada, la compra permanece en su mes de origen. Las ventas sin compra acreditada conservan coste y margen pendientes; — nunca significa cero. Esta tabla no es una fuente aditiva al producto ni a los bloques.</p>
    <div className="tablewrap"><table aria-label={`Zoom por cliente ${period}`}>
      <thead><tr>{['Cliente final', 'Venta · nº / mes', 'Compras · nº / mes origen / destino / coste / estado', 'Meses origen', 'Mes destino', 'Venta', 'Coste', 'Margen', 'Estado / vínculo', 'Alertas'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{selected.map((row, index) => <tr key={`${row.sale?.id ?? row.purchases[0]?.sourceId ?? 'pending'}-${index}`}>
        <th scope="row">{row.customer ?? '— cliente final pendiente'}</th>
        <td>{row.sale ? <>{row.sale.number}<div className="small muted">{row.sale.month}</div></> : <span className="muted">— pendiente · sin venta casada</span>}</td>
        <td style={{ whiteSpace: 'normal', minWidth: 230 }}>{row.purchases.length ? <ul className="clean small">{row.purchases.map((purchase, pi) => <li key={`${purchase.sourceId}-${pi}`}>
          <b>{purchase.number ?? '— número pendiente'}</b> · origen {purchase.originalMonth} → destino {purchase.destinationMonth} · {money(purchase.cost)}{purchase.cost === null ? ' · pendiente' : ''} · {purchase.status}
        </li>)}</ul> : <span className="muted">— pendiente · sin compra acreditada</span>}</td>
        <td>{row.originalMonths.length ? row.originalMonths.join(', ') : '— pendiente'}</td><td>{row.destinationMonth}</td>
        <td className="n"><Money value={row.income} /></td><td className="n"><Money value={row.cost} /></td><td className="n"><Money value={row.margin} /></td>
        <td style={{ whiteSpace: 'normal', minWidth: 180 }}><State value={row.status} /><div className="small">{matchLabels[row.matchStatus] ?? 'Vínculo pendiente de revisar'}</div></td>
        <td style={{ whiteSpace: 'normal', minWidth: 240 }}>{row.alerts.length ? <ul className="clean small">{row.alerts.map((alert, ai) => <li key={ai}>{readableAlert(alert)}</li>)}</ul> : <span className="muted">Sin alertas de esta asignación</span>}</td>
      </tr>)}{!selected.length && <tr><td colSpan={10} className="muted">Sin detalle Zoom por factura/cliente para este mes. La ausencia de filas no acredita ventas ni costes cero.</td></tr>}</tbody>
    </table></div>
  </section>;
}

const destinationLabels = { IO_TELECOM: 'IO telecom', DRAXTON_TELECOM: 'Draxton telecom', GGCC_TELECOM: 'GGCC telecom' } as const;
function TelecomMonth({ month, subgroups }: { month: Pr18DraxtonTelecomMonth; subgroups: readonly Pr18DraxtonTelecomSubgroup[] }) {
  return <>
    <p className="help">Comparativa del mes seleccionado · BASE sin IVA. Cuota GGCC, facturación vinculada, coste del módulo y facturas TE + TM son referencias distintas: no se suman ni se sustituyen entre sí.</p>
    <p role="note"><strong>{month.periodState === 'OPEN' ? 'MES ABIERTO · no cierre' : 'PROVISIONAL · no conciliado'}</strong>. Sin vínculo explícito a GGCC, la cuota facturada Draxton queda pendiente, aunque existan líneas analíticas o una cuota contractual.</p>
    <div className="tablewrap"><table aria-label={`Draxton telecomunicaciones ${month.mes}`}><thead><tr>
      {['Mes', 'Cuota GGCC · contrato', 'Cuota facturada Draxton · vínculo explícito', 'Coste módulo · referencia existente', 'Coste módulo observado', 'Coste módulo estimado · no real', 'TE + TM facturado a IO · neto del mes'].map(label => <th scope="col" key={label}>{label}</th>)}
    </tr></thead><tbody><tr><th scope="row">{month.mes}</th>
      <td className="n"><Money value={month.quotaGGCC} /></td><td className="n"><Money value={month.cuotaFacturadaDrax} /></td>
      <td className="n"><Money value={month.telefonicaModuleCost} /></td><td className="n"><Money value={month.telefonicaModuleObservedCost} /></td><td className="n"><Money value={month.telefonicaModuleEstimatedCost} /></td><td className="n"><Money value={month.telefonicaInvoicedIo} /></td>
    </tr></tbody></table></div>
    <p className="small">Líneas analíticas observadas, sólo contraste no conciliado: {money(month.draxtonAnalyticalBilled)} · {month.draxtonAnalyticalLineCount} líneas · {month.draxtonExplicitInvoiceLinkCount} vínculos explícitos. No son facturación GGCC acreditada sin vínculo.</p>
    <p className="small">Cobertura TE + TM: {month.invoiceCoverage === 'NO_DOCUMENTS_IN_COPY' ? 'sin documentos en la copia; no demuestra coste cero' : 'documentos observados, cobertura parcial'}. Incluye las facturas atribuidas a Draxton y los abonos ya neteados; excluye Telefónica Soluciones / Acens e IVA. No equivale únicamente al producto IO telecom.</p>
    <p className="small" role="note">{month.coverageNote}</p>
    {subgroups.length > 0 && <><h3>Subgrupos telecom dentro de Draxton recurrente · no aditivos</h3><p className="small">Del bloque Draxton recurrente seleccionado, sin reconstruir ventas ni trasladar el alta a Instalaciones.</p><div className="tablewrap"><table aria-label="Subgrupos Draxton telecom del mes"><thead><tr><th scope="col">Subgrupo</th><th scope="col">Contrato</th><th scope="col" className="n">Ingreso incluido en Draxton</th><th scope="col">Naturaleza</th></tr></thead><tbody>{subgroups.map((row, index) => <tr key={`${row.id}-${index}`}><th scope="row">{row.label}</th><td>{row.contractCode}</td><td className="n"><Money value={row.income} /></td><td>{row.recurring ? 'Recurrente' : 'Puntual · no recurrente'}</td></tr>)}</tbody></table></div></>}
    <details className="small"><summary>Documentos de soporte del mes · sólo consulta, no sumar</summary><p>Las referencias de otros meses soportan el coste del módulo: no forman parte de TE + TM facturado este mes. No se infieren circuitos, fechas de activación ni vínculos de venta.</p>
      <div className="tablewrap"><table aria-label="Documentos de soporte telecom"><thead><tr>{['Documento', 'Fecha', 'Tipo / base temporal', 'Destino vigente', 'Base sin IVA', 'Nota de vínculo'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{month.documents.map((document, index) => <tr key={`${document.id}-${index}`}><th scope="row">{document.numero}</th><td>{document.fecha}</td><td>{document.kind === 'SUPPLIER_CREDIT' ? 'Abono proveedor' : document.kind === 'DRAXTON_SALE' ? 'Venta Draxton' : 'Factura proveedor'}<div className="muted">{document.role === 'INVOICE_MONTH' ? 'Mes de factura' : 'Referencia del módulo · no factura de este mes'}</div></td><td>{destinationLabels[document.destination]}</td><td className="n">{money(document.base)}</td><td style={{ whiteSpace: 'normal', minWidth: 240 }}>{document.linkNote}</td></tr>)}{!month.documents.length && <tr><td colSpan={6}>Sin documentos en esta copia; importes pendientes, no cero.</td></tr>}</tbody></table></div>
    </details>
  </>;
}

export function Pr18DraxtonTelecomDetails({ period, subgroups = [] }: { period: string; subgroups?: readonly Pr18DraxtonTelecomSubgroup[] }) {
  // Only the selected month is rendered; the safe static dataset is lazy-loaded
  // with this panel by RentabilidadClient, not imported into the initial shell.
  const month = getPr18DraxtonTelecomMonth(period);
  return <section className="panel" aria-labelledby="pr18-telecom-title"><h2 id="pr18-telecom-title">Draxton telecomunicaciones · {period}</h2>
    <p className="small muted">Verificación documental PR18 al 06/12/2026. Foto de lectura para contraste; no sustituye los datos vivos del módulo ni acredita cambios posteriores.</p>
    {month ? <TelecomMonth month={month} subgroups={subgroups} /> : <p className="muted">Sin evidencia telecom para este mes; — pendiente, nunca coste o venta cero.</p>}
    <p className="small" role="note"><strong>NO ADITIVO.</strong> No añade costes, ingresos, margen ni otro bloque. AC006 / AC021 (AC-E6TG-100006 y AC-E6TG-100021) son correctos y permanecen en IO; ya están incluidos en el neto de su mes. Escenarios A/B descartados, sin trasladarlos a Draxton.</p>
    <p className="small">Barcelona / Sant Vicenç: el cambio observado hasta 2.083,06 € (primer mes completo en agosto; julio parcial) no acredita el día técnico de activación. No se deduce de esa cifra ni de la fecha de factura.</p>
    <p className="small">Abril · contrato 5757 / DRAX26/24: 3.027,07 € recurrentes + 137,00 € puntuales dentro de Draxton. No son 3.164,07 € recurrentes, no son Instalaciones ni un sexto bloque, y no se suman de nuevo al informe.</p>
  </section>;
}

/** Presentation only: no fetch, storage, hooks, effects, credentials or mutations. */
export default function Pr18Details({ period, zoomRows, subgroups = [] }: { period: string; zoomRows: readonly ZoomCustomerAllocation[]; subgroups?: readonly Pr18DraxtonTelecomSubgroup[] }) {
  return <><Pr18ZoomDetails period={period} rows={zoomRows} /><Pr18DraxtonTelecomDetails period={period} subgroups={subgroups} /></>;
}
