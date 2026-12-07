'use client';
import { FilterTable, eur, monthLabel, type TCol } from '@/components/io-ui/kit';
import { PERSONAL_SCOPE_NOTE } from './CompactBusinessSummary';
import { summaryValue, summaryPercentTone } from './summary-format';
import type { PublishedPeriodModel, PublishedMetrics, PublishedProduct, PublishedClient, PublishedMonthAmounts } from './published-period-model';

const money = (value: number | null | undefined) => eur(value, 2);
function Percent({ value }: { value: number | null | undefined }) { return <span className={`summary-pct--${summaryPercentTone(value)}`}>{summaryValue(value, 'marginPct', 2)}</span>; }
function columns<T extends PublishedMetrics>(): TCol<T>[] {
  return [
    { key: 'income', label: 'Ingreso', n: true, render: row => money(row.income) },
    { key: 'cost', label: 'Coste', n: true, render: row => <>{money(row.cost)}{row.estimated && <div className="small muted">incluye ESTIMADO</div>}</> },
    { key: 'margin', label: 'Margen', n: true, render: row => money(row.margin) },
    { key: 'marginPct', label: 'Margen %', n: true, render: row => <Percent value={row.marginPct} /> },
    { key: 'state', label: 'Estado', noSort: true, render: row => <span className={`pill ${row.pending || row.estimated ? 'mod' : 'ok'}`}>{row.pending ? 'Pendiente · cobertura incompleta' : row.estimated ? 'Estimado / provisional' : 'Publicado'}</span> },
  ];
}
function Months({ rows, label }: { rows: PublishedMonthAmounts[]; label: string }) {
  return <div className="tablewrap"><table aria-label={label}><thead><tr><th>Mes publicado</th><th className="n">Ingreso</th><th className="n">Coste</th><th className="n">Margen</th><th>Estado</th></tr></thead><tbody>{rows.map(row => <tr key={row[0]}><th scope="row">{monthLabel(row[0])}</th><td className="n">{money(row[1])}</td><td className="n">{money(row[4])}</td><td className="n">{money(row[5])}</td><td>{row[7] ? 'Pendiente · no es cero' : row[3] !== null && row[3] !== 0 ? 'Incluye estimado' : 'Publicado'}</td></tr>)}</tbody></table></div>;
}
function Attribution({ product }: { product: PublishedProduct }) {
  const a = product.attribution;
  if (!a) return null;
  return <section aria-label={`Atribución anual ${product.product}`}>
    {a.proportional && <p className="small" role="note"><strong>{a.label}</strong>. El porcentaje del cliente procede del reparto del ingreso, no de consumo ni factura individual acreditados.</p>}
    <p className="small">Coste proveedor conocido: {money(a.providerCost)} · documentado real: {money(a.providerReal)} · estimado, no real: {money(a.providerEstimated)}. Coste directo acreditado: {money(a.directCost)}. Detalle explicativo no aditivo.</p>
    <div className="tablewrap"><table aria-label={`Coste sin cliente ${product.product}`}><tbody><tr><th scope="row">Coste sin cliente que lo facture</th><td className="n">{a.residual === null ? 'pendiente / no acreditado' : money(a.residual)}</td><td style={{ whiteSpace: 'normal' }}>Saldo conocido sin atribución: {money(a.unattributedBalance)} = coste proveedor − coste documentado directo. No demuestra que no se haya facturado al cliente ni es otro coste a sumar. {a.pendingReason}</td></tr></tbody></table></div>
    <details className="fold"><summary>Evidencia mensual de atribución</summary><div className="foldbody"><div className="tablewrap"><table aria-label={`Atribución mensual ${product.product}`}><thead><tr><th>Mes</th><th className="n">Proveedor</th><th className="n">Directo acreditado</th><th className="n">Saldo sin atribución</th><th>Estado</th></tr></thead><tbody>{a.months.map(month => <tr key={month.month}><th scope="row">{monthLabel(month.month)}</th><td className="n">{money(month.providerCost)}</td><td className="n">{money(month.directCost)}</td><td className="n">{money(month.unattributedBalance)}</td><td>{month.residual === null ? 'Atribución pendiente; no coste cero' : 'Censo conciliado'}{month.direct.map(d => <div className="small" key={d.source}>{d.clientName} · contrato {d.contractCode}{d.domain ? ` · dominio exacto ${d.domain}` : ' · vínculo documental único'} · {money(d.amount)}</div>)}</td></tr>)}</tbody></table></div></div></details>
  </section>;
}
function AnnualZoom({ model }: { model: PublishedPeriodModel }) {
  return <section className="panel"><h2>Zoom por cliente · Año {model.year}</h2>
    <p className="help">Todas las ventas y compras incluidas en los meses cerrados. Coste íntegro al mes de venta por cliente final, sin mensualizar. Sin venta casada, la compra permanece en su mes de origen. No aditivo al producto ni a los bloques.</p>
    <div className="tablewrap"><table aria-label="Zoom anual por cliente y mes de venta"><thead><tr><th>Cliente final</th><th>Venta · número / mes</th><th>Compras · origen → destino</th><th className="n">Venta</th><th className="n">Coste</th><th className="n">Margen</th><th>Estado</th></tr></thead><tbody>{model.zoom.map((row, index) => <tr key={`${row.sale?.id ?? row.purchases[0]?.sourceId ?? 'pending'}-${index}`}><th scope="row">{row.customer ?? 'Cliente final pendiente'}</th><td>{row.sale ? <>{row.sale.number}<div className="small">Mes de venta: {monthLabel(row.sale.month)}</div></> : <>Sin venta casada<div className="small">Mes conservado: {monthLabel(row.destinationMonth)}</div></>}</td><td style={{ whiteSpace: 'normal', minWidth: 250 }}>{row.purchases.length ? row.purchases.map(p => <div className="small" key={p.sourceId}><b>{p.number ?? 'N.º pendiente'}</b> · {p.originalMonth} → {p.destinationMonth} · {money(p.cost)} · {p.status}</div>) : 'Sin compra acreditada · pendiente, no cero'}</td><td className="n">{money(row.income)}</td><td className="n">{money(row.cost)}</td><td className="n">{money(row.margin)}</td><td>{row.matchStatus === 'MISSING_PURCHASE' ? 'Venta sin coste acreditado' : row.matchStatus === 'UNMATCHED_PURCHASE' ? 'Compra sin venta casada' : row.matchStatus === 'INVALID_PURCHASE' ? 'Compra pendiente de validar' : 'Casado por cliente final'}<div className="small muted">{row.status}</div></td></tr>)}</tbody></table></div>
  </section>;
}
function Products({ model }: { model: PublishedPeriodModel }) {
  return <>
    <section className="panel"><h2>Por producto · Año {model.year}</h2><p className="help">Enero–{monthLabel(model.through)}. Despliega un producto para ver todos sus clientes del acumulado. Contratos únicos, no suma de contratos-mes. Contraste analítico de los informes mensuales, no otra fuente a sumar a los cinco bloques.</p>
      <FilterTable rows={model.products} rowKey={row => row.product} search="Buscar producto…" searchText={row => row.product} ariaLabel="Productos del año" pageSize={30} initialSort={{ key: 'income', dir: 'desc' }} cols={[
        { key: 'product', label: 'Producto', render: row => <><b>{row.product}</b>{row.attribution?.proportional && <div className="small muted">{row.attribution.label}</div>}</> },
        { key: 'clientCount', label: 'Clientes', n: true }, { key: 'contractCount', label: 'Contratos únicos', n: true }, ...columns<PublishedProduct>(),
      ]} expand={product => <div data-annual-product={product.product}>
        <h3>{product.product} · clientes del acumulado</h3><Attribution product={product} />
        <FilterTable rows={product.clients} rowKey={row => row.clientCode} search="Buscar cliente del producto…" searchText={row => `${row.clientName} ${row.clientCode}`} ariaLabel={`Clientes anuales ${product.product}`} pageSize={20} cols={[
          { key: 'clientName', label: 'Cliente', render: row => <>{row.clientName}<div className="small muted">{row.clientCode}</div></> },
          { key: 'contracts', label: 'Contratos', render: row => row.contractCodes.join(', ') }, ...columns<typeof product.clients[number]>(),
        ]} />
        <details className="fold"><summary>Ver importes publicados mes a mes</summary><div className="foldbody"><Months rows={product.monthly} label={`Meses de ${product.product}`} /></div></details>
      </div>} />
    </section><AnnualZoom model={model} />
  </>;
}
function Clients({ model }: { model: PublishedPeriodModel }) {
  return <section className="panel"><h2>Por cliente · Año {model.year}</h2><p className="help">Contratos únicos por cliente en el período publicado. El coste de Draxton no se divide por sociedades por suposición: permanece en Draxton (grupo). Los contratos proporcionales mantienen su etiqueta no real.</p>
    <FilterTable rows={model.clients} rowKey={row => row.clientCode} search="Buscar cliente o código…" searchText={row => `${row.clientName} ${row.clientCode}`} ariaLabel="Clientes del año" initialSort={{ key: 'income', dir: 'desc' }} cols={[
      { key: 'clientName', label: 'Cliente', render: row => <><b>{row.clientName}</b><div className="small muted">{row.clientCode}</div>{row.contracts.some(contract => contract.costInDraxtonGroup) && <a href="#draxton" className="small">coste en bloque Draxton (grupo)</a>}</> },
      { key: 'contractCount', label: 'Contratos únicos', n: true }, ...columns<PublishedClient>(),
    ]} expand={client => <><h3>{client.clientName} · contratos del acumulado</h3><FilterTable rows={client.contracts} rowKey={row => `${row.product}/${row.contractCode}`} ariaLabel={`Contratos anuales ${client.clientCode}`} pageSize={20} cols={[
      { key: 'contractCode', label: 'Contrato' }, { key: 'product', label: 'Producto', render: row => <>{row.product}{row.proportionalCost && <div className="small">coste repartido proporcionalmente, no real</div>}{row.costInDraxtonGroup && <div><a href="#draxton" className="small">coste en bloque Draxton (grupo)</a></div>}</> }, ...columns<typeof client.contracts[number]>(),
    ]} expand={contract => <Months rows={contract.monthly} label={`Meses contrato ${contract.contractCode}`} />} /><details className="fold"><summary>Importes del cliente por mes</summary><div className="foldbody"><Months rows={client.monthly} label={`Meses cliente ${client.clientCode}`} /></div></details></>} />
  </section>;
}
function Draxton({ model }: { model: PublishedPeriodModel }) {
  const rows = [model.draxton.recurring, ...(model.draxton.projects ? [model.draxton.projects] : [])];
  return <section className="panel"><h2>Draxton (grupo) · Año {model.year}</h2><p className="help">Suma de cada mes cerrado publicado. Recurrente e instalaciones/proyectos separados; no se multiplica la cuota ni se usa una proyección viva de GGCC.</p><p className="small" role="note"><b>Margen después de comisión comercial.</b> La comisión de Josep Verdura ya está incluida una vez en los costes publicados de cada mes; no es otro coste a sumar. Internet Draxton está dentro de Draxton recurrente y participa en el reparto agregado de personal.</p>
    <div className="tablewrap"><table aria-label="Draxton acumulado publicado"><thead><tr><th>Bloque incluido</th><th className="n">Ingreso</th><th className="n">Coste</th><th className="n">Margen</th><th className="n">Margen %</th><th className="n">Después de personal</th><th className="n">Después de personal %</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><th scope="row">{row.id === 'DRAXTON_RECURRENTE' ? 'Draxton recurrente' : 'Instalaciones Draxton · proyectos'}</th><td className="n">{money(row.income)}</td><td className="n">{money(row.cost)}</td><td className="n">{money(row.margin)}</td><td className="n"><Percent value={row.marginPct} /></td><td className="n">{money(row.afterPersonal)}</td><td className="n"><Percent value={row.afterPersonalMarginPct} /></td></tr>)}</tbody></table></div>
    <p className="small muted">Importes ya incluidos en sus bloques; no se suman de nuevo al consolidado. Incluye estimaciones y partidas pendientes según el informe publicado.</p><p className="small" role="note">{PERSONAL_SCOPE_NOTE}</p>
    <h3>Mes a mes · recurrente y proyectos</h3><div className="tablewrap"><table aria-label="Draxton mensual dentro del año"><thead><tr><th>Mes</th><th className="n">Ingreso recurrente</th><th className="n">Coste recurrente</th><th className="n">Margen recurrente</th><th className="n">Después de personal recurrente</th><th className="n">Ingreso proyectos</th><th className="n">Coste proyectos</th><th className="n">Margen proyectos</th></tr></thead><tbody>{model.draxton.monthly.map(row => <tr key={row.month}><th scope="row">{monthLabel(row.month)}</th><td className="n">{money(row.recurring.income)}</td><td className="n">{money(row.recurring.cost)}</td><td className="n">{money(row.recurring.margin)}</td><td className="n">{money(row.recurring.afterPersonal)}</td><td className="n">{money(row.projects?.income)}</td><td className="n">{money(row.projects?.cost)}</td><td className="n">{money(row.projects?.margin)}</td></tr>)}</tbody></table></div>
  </section>;
}

export default function PublishedPeriodDetails({ model, view }: { model: PublishedPeriodModel; view: 'productos' | 'clientes' | 'draxton' }) {
  return view === 'productos' ? <Products model={model} /> : view === 'clientes' ? <Clients model={model} /> : <Draxton model={model} />;
}
