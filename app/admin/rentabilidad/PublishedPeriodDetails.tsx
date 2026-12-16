'use client';
import { useState } from 'react';
import { FilterTable, eur, monthLabel, type TCol } from '@/components/io-ui/kit';
import { PERSONAL_SCOPE_NOTE } from './CompactBusinessSummary';
import { summaryValue, summaryPercentTone } from './summary-format';
import { resolvePublishedContractDetails, resolvePublishedProductSources } from './published-period-model';
import type { PublishedPeriodModel, PublishedMetrics, PublishedProduct, PublishedClient, PublishedMonthAmounts, PublishedContract, PublishedCostComponent } from './published-period-model';
import RedProviderTable from './RedProviderTable';
import StructureGroupPanel from './StructureGroupPanel';
import AnnualServicesPanel from './AnnualServicesPanel';
import AnnualRegistryPanel from './AnnualRegistryPanel';
import DocumentaryStructurePanel from './DocumentaryStructurePanel';

const money = (value: number | null | undefined) => eur(value, 2);
const cents = (n: number) => Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100);
const add = (values: (number | null)[]): number | null => !values.length || values.some(v => v === null)
  ? null : values.reduce<number>((s, v) => s + cents(v!), 0) / 100;
const providerName = (s: PublishedCostComponent) => s.provider || s.component || 'Proveedor sin identificar';
const components = (model: PublishedPeriodModel, contract: PublishedContract, provider = '') => resolvePublishedContractDetails(model, contract).flatMap(d => d.components)
  .filter(s => !provider || providerName(s) === provider);

/** Never reuse full-client totals for a contract sub-selection; sum the native monthly tuples. */
export function publishedSelection(contracts: PublishedContract[]): PublishedMetrics & { monthly: PublishedMonthAmounts[] } {
  const groups = new Map<string, PublishedMonthAmounts[]>();
  for (const row of contracts.flatMap(k => k.monthly)) groups.set(row[0], [...(groups.get(row[0]) ?? []), row]);
  const monthly: PublishedMonthAmounts[] = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([month, rows]) =>
    [month, ...[1, 2, 3, 4, 5, 6].map(i => add(rows.map(r => r[i] as number | null))), rows.some(r => r[7])] as PublishedMonthAmounts);
  const income = add(monthly.map(r => r[1])), costReal = add(monthly.map(r => r[2])), costEstimated = add(monthly.map(r => r[3]));
  const cost = add(monthly.map(r => r[4])), margin = add(monthly.map(r => r[5])), marginIncome = add(monthly.map(r => r[6]));
  return { income, costReal, costEstimated, cost, margin, marginIncome, monthly,
    marginPct: cost === null || margin === null || !marginIncome ? null : Math.round(10000 * margin / marginIncome) / 100,
    pending: monthly.some(r => r[7]) || [income, cost, margin].some(v => v === null),
    estimated: monthly.some(r => r[3] !== null && r[3] !== 0) };
}
export function productContracts(model: PublishedPeriodModel, product: PublishedProduct, clientCode: string): PublishedContract[] {
  const census = product.clients.find(c => c.clientCode === clientCode);
  const client = model.clients.find(c => c.clientCode === clientCode);
  return census && client ? client.contracts.filter(k => k.product === product.product && census.contractCodes.includes(k.contractCode)) : [];
}
function scopeMetrics(model: PublishedPeriodModel, contracts: PublishedContract[], provider = ''): PublishedMetrics {
  const total = publishedSelection(contracts);
  if (!provider) return contracts.some(k => k.costInDraxtonGroup) ? { ...total, margin: null, marginPct: null } : total;
  const sources = contracts.flatMap(k => components(model, k, provider));
  return { ...total, cost: add(sources.map(s => s.amount)),
    costReal: add(sources.filter(s => s.status === 'REAL').map(s => s.amount)),
    costEstimated: add(sources.filter(s => s.status === 'ESTIMADO').map(s => s.amount)),
    margin: null, marginPct: null, pending: total.pending || sources.some(s => s.amount === null || !['REAL', 'ESTIMADO'].includes(s.status)),
    estimated: sources.some(s => s.status === 'ESTIMADO') };
}
type MonthlyComponent = PublishedCostComponent & { month: string };
const sourceKey = (s: MonthlyComponent) => s.sourceId === null ? null : JSON.stringify([s.month, providerName(s), s.component, s.status, s.sourceId]);
export function publishedUnallocated(model: PublishedPeriodModel, product: PublishedProduct, contracts: PublishedContract[], provider = '') {
  const assigned = contracts.flatMap(k => resolvePublishedContractDetails(model, k).flatMap(d => d.components.map(s => ({ ...s, month: d.month }))));
  const allocations = new Map<string, MonthlyComponent[]>(), unknownScopes = new Set<string>();
  const scope = (s: MonthlyComponent) => JSON.stringify([s.month, providerName(s)]);
  for (const s of assigned) {
    const key = sourceKey(s);
    if (key === null) unknownScopes.add(scope(s));
    else allocations.set(key, [...(allocations.get(key) ?? []), s]);
  }
  const groups = new Map<string, MonthlyComponent[]>();
  resolvePublishedProductSources(model, product).forEach((s, i) => { const key = sourceKey(s) ?? `anonymous-${i}`; groups.set(key, [...(groups.get(key) ?? []), s]); });
  return [...groups].map(([key, sources]) => {
    const source = sources[0], identity = sourceKey(source), total = add(sources.map(s => s.amount));
    const matched = identity === null ? [] : allocations.get(identity) ?? [];
    const unknown = identity === null || unknownScopes.has(scope(source));
    const allocated = unknown ? null : matched.length ? add(matched.map(s => s.amount)) : 0;
    return { key, source, total, allocated, residual: total === null || allocated === null ? null : (cents(total) - cents(allocated)) / 100 };
  }).filter(r => !provider || providerName(r.source) === provider);
}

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
function ComponentList({ sources }: { sources: PublishedCostComponent[] }) {
  return sources.length ? <ul className="small">{sources.map((s, i) => <li key={i}><b>{s.component ?? providerName(s)}</b>{s.component && s.provider ? ` · ${s.provider}` : ''}: {money(s.amount)} · {s.status}<div className="muted">{s.sourceId ?? 'Referencia pendiente'}</div></li>)}</ul> : <span className="small muted">Sin fuentes públicas de proveedor disponibles; no implica coste cero.</span>;
}
function ContractMonths({ model, contract, provider = '' }: { model: PublishedPeriodModel; contract: PublishedContract; provider?: string }) {
  const details = resolvePublishedContractDetails(model, contract);
  return <><p className="small">Tarifa, Mb y cuota son los publicados de cada mes, no una tarifa ni una cuota anual. Los componentes explican el coste ya incluido; no se suman de nuevo.</p>
    <div className="tablewrap"><table aria-label={`Detalle mensual contrato ${contract.contractCode}`}><thead><tr><th>Mes</th><th>Tarifa</th><th>Proveedor contrato</th><th className="n">Mb</th><th className="n">Cuota mensual</th><th className="n">Ingreso</th><th className="n">{provider ? 'Coste parcial seleccionado' : 'Coste'}</th><th>Coste por componente / fuente</th><th className="n">Margen</th></tr></thead><tbody>{contract.monthly.map(row => {
      const d = details.find(d => d.month === row[0]), sources = (d?.components ?? []).filter(s => !provider || providerName(s) === provider);
      return <tr key={row[0]}><th scope="row">{monthLabel(row[0])}</th><td>{d?.tariff ?? '—'}</td><td>{d?.provider ?? '—'}</td><td className="n">{d?.speedMbps ?? '—'}</td><td className="n">{money(d?.contractedIncome)}</td><td className="n">{money(row[1])}</td><td className="n">{contract.costInDraxtonGroup && !provider ? <a href="#draxton">coste en bloque Draxton (grupo)</a> : money(provider ? add(sources.map(s => s.amount)) : row[4])}{!provider && row[3] !== null && row[3] !== 0 && <div className="small">Incluye ESTIMADO</div>}</td><td><ComponentList sources={sources} />{row[7] && <div className="small">Pendiente · cobertura incompleta</div>}</td><td className="n">{money(provider || contract.costInDraxtonGroup ? null : row[5])}</td></tr>;
    })}</tbody></table></div></>;
}
function ContractTable({ model, contracts, label, provider = '' }: { model: PublishedPeriodModel; contracts: PublishedContract[]; label: string; provider?: string }) {
  const rows = contracts.map(k => ({ ...k, ...scopeMetrics(model, [k], provider) }));
  return <FilterTable rows={rows} rowKey={row => `${row.product}/${row.contractCode}`} ariaLabel={label} pageSize={20} cols={[
    { key: 'contractCode', label: 'Contrato' }, { key: 'product', label: 'Producto', render: row => <>{row.product}{row.proportionalCost && <div className="small">coste repartido proporcionalmente, no real</div>}{row.costInDraxtonGroup && <div><a href="#draxton" className="small">coste en bloque Draxton (grupo)</a></div>}</> },
    { key: 'monthlyTerms', label: 'Tarifa · Mb · cuota', noSort: true, render: () => 'Ver detalle mensual; sin valor anual único' },
    ...scopeColumns<typeof rows[number]>(provider),
  ]} totals={() => totals(model, contracts, provider)} expand={contract => <ContractMonths model={model} contract={contract} provider={provider} />} />;
}
function scopeColumns<T extends PublishedMetrics>(provider: string): TCol<T>[] {
  return columns<T>().map(col => col.key === 'cost' && provider ? { ...col, label: 'Coste parcial seleccionado' } : col);
}
function totals(model: PublishedPeriodModel, contracts: PublishedContract[], provider = '') {
  const m = scopeMetrics(model, contracts, provider);
  return { clientName: 'Subtotal contratos visibles', contractCode: 'Subtotal contratos visibles', income: money(m.income), cost: money(m.cost), margin: money(m.margin), marginPct: <Percent value={m.marginPct} /> };
}
export function ProductDetail({ model, product }: { model: PublishedPeriodModel; product: PublishedProduct }) {
  const [provider, setProvider] = useState('');
  const allContracts = product.clients.flatMap(c => productContracts(model, product, c.clientCode));
  const providers = [...new Set([...resolvePublishedProductSources(model, product), ...allContracts.flatMap(k => components(model, k))].map(providerName))].sort();
  const clients = product.clients.flatMap(c => {
    const contracts = productContracts(model, product, c.clientCode).filter(k => !provider || components(model, k, provider).length > 0);
    return contracts.length ? [{ ...c, ...scopeMetrics(model, contracts, provider), contracts, contractCodes: contracts.map(k => k.contractCode) }] : [];
  });
  // A published component may already be assigned to a contract in another product.
  // Reconcile its exact public locator against the entire assigned census, not only visible clients.
  const residual = publishedUnallocated(model, product, model.clients.flatMap(c => c.contracts), provider);
  return <div data-annual-product={product.product}><h3>{product.product} · clientes del acumulado</h3>
    {product.product === 'Red propia' && <RedProviderTable model={model} />}
    <label>Proveedor de coste <select className="f" aria-label={`Proveedor de coste · ${product.product}`} value={provider} onChange={e => setProvider(e.target.value)}><option value="">Todos los proveedores de coste</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label>
    <p className="help">Sólo contratos de {product.product}. {provider ? 'Coste parcial de las fuentes del proveedor seleccionado. Margen oculto: no es el margen completo del contrato.' : 'Subtotales de los contratos visibles; el coste sin repartir no se asigna a clientes.'}</p>
    {!provider && <Attribution product={product} />}
    <FilterTable rows={clients} rowKey={row => row.clientCode} search="Buscar cliente del producto…" searchText={row => `${row.clientName} ${row.clientCode}`} ariaLabel={`Clientes anuales ${product.product}`} pageSize={20} cols={[
      { key: 'clientName', label: 'Cliente', render: row => <>{row.clientName}<div className="small muted">{row.clientCode}</div></> },
      { key: 'contracts', label: 'Contratos', render: row => row.contractCodes.join(', ') }, ...scopeColumns<typeof clients[number]>(provider),
    ]} totals={rows => totals(model, rows.flatMap(c => c.contracts), provider)} expand={client => <ContractTable model={model} contracts={client.contracts} label={`Contratos anuales ${client.clientCode} · ${product.product}`} provider={provider} />} />
    <details className="fold" open><summary>Costes sin repartir · saldo de fuentes del producto menos fuentes asignadas a contratos</summary><p className="small">Saldo mensual aritmético, no otro coste ni casado documental. Reales, estimados y abonos conservan su estado y signo. Sin referencia exacta, pendiente.</p><div className="tablewrap"><table aria-label={`Costes sin repartir · ${product.product}`}><thead><tr><th>Mes</th><th>Proveedor / componente</th><th>Fuente / estado</th><th className="n">Producto</th><th className="n">Asignado</th><th className="n">Sin repartir</th></tr></thead><tbody>{residual.map(r => <tr key={r.key}><td>{monthLabel(r.source.month)}</td><td>{providerName(r.source)}{r.source.component && <div>{r.source.component}</div>}</td><td>{r.source.sourceId ?? 'Referencia pendiente'} · {r.source.status}</td><td className="n">{money(r.total)}</td><td className="n">{money(r.allocated)}</td><td className="n">{r.residual === null ? 'pendiente' : money(r.residual)}</td></tr>)}{!residual.length && <tr><td colSpan={6}>Sin fuentes públicas disponibles; saldo pendiente.</td></tr>}</tbody></table></div></details>
    <details className="fold"><summary>Ver importes publicados mes a mes · producto completo, sin filtro de proveedor</summary><div className="foldbody"><Months rows={product.monthly} label={`Meses de ${product.product}`} /></div></details>
  </div>;
}
function Products({ model }: { model: PublishedPeriodModel }) {
  return <><section className="panel"><h2>Por producto · Año {model.year}</h2><p className="help">Enero–{monthLabel(model.through)}. Producto → cliente → sólo contratos del producto, por código exacto. Contratos únicos, no contratos-mes. Contraste mensual publicado, no otra fuente a sumar a los cinco bloques.</p>
    {!!model.productAdjustments?.length && <details className="fold"><summary>Ajustes entre productos · DECT a Comunicaciones unificadas</summary><p className="small">Reclasificación autorizada por Víctor; facturación global y cinco bloques idénticos. Importes agregados de cada mes, no suma de cuotas redondeadas.</p><div className="tablewrap"><table aria-label="Ajustes de productos publicados"><thead><tr><th>Mes</th><th>Tarifa</th><th>Origen</th><th>Destino</th><th className="n">Ingreso trasladado</th></tr></thead><tbody>{model.productAdjustments.map((a, index) => <tr key={index}><td>{monthLabel(a.month)}</td><td>{a.tariff}</td><td>{a.fromProduct}</td><td>{a.toProduct}</td><td className="n">{money(a.income)}</td></tr>)}</tbody></table></div></details>}
    <FilterTable rows={model.products} rowKey={row => row.product} search="Buscar producto…" searchText={row => row.product} ariaLabel="Productos del año" pageSize={30} initialSort={{ key: 'income', dir: 'desc' }} cols={[
      { key: 'product', label: 'Producto', render: row => <><b>{row.product}</b>{row.attribution?.proportional && <div className="small muted">{row.attribution.label}</div>}</> },
      { key: 'clientCount', label: 'Clientes', n: true }, { key: 'contractCount', label: 'Contratos únicos', n: true }, ...columns<PublishedProduct>(),
    ]} expand={product => <ProductDetail model={model} product={product} />} />
  </section><AnnualZoom model={model} /></>;
}
export function selectedClients(model: PublishedPeriodModel, category = '', product = ''): PublishedClient[] {
  const accepted = new Set(model.products.filter(p => (!category || p.category === category) && (!product || p.product === product)).map(p => p.product));
  return model.clients.flatMap(c => {
    const contracts = c.contracts.filter(k => accepted.has(k.product));
    return contracts.length ? [{ ...c, ...publishedSelection(contracts), ...scopeMetrics(model, contracts), contracts, contractCount: new Set(contracts.map(k => k.contractCode)).size }] : [];
  });
}
function Clients({ model }: { model: PublishedPeriodModel }) {
  const [category, setCategory] = useState(''), [product, setProduct] = useState('');
  const categories = [...new Set(model.products.map(p => p.category).filter(Boolean))].sort();
  const products = model.products.filter(p => !category || p.category === category);
  const clients = selectedClients(model, category, product);
  return <section className="panel"><h2>Por cliente · Año {model.year}</h2><p className="help">Contratos únicos por cliente en el período publicado. El coste de Draxton no se divide por sociedades por suposición: permanece en Draxton (grupo). Los contratos proporcionales mantienen su etiqueta no real. Subtotales de contratos seleccionados, sumados desde cada mes publicado; no son el total completo del cliente.</p>
    <FilterTable rows={clients} rowKey={row => row.clientCode} search="Buscar cliente o código…" searchText={row => `${row.clientName} ${row.clientCode}`} ariaLabel="Clientes del año" initialSort={{ key: 'income', dir: 'desc' }} filters={<>
      <label>Categoría <select aria-label="Categoría de contratos del año" value={category} onChange={e => { setCategory(e.target.value); setProduct(''); }}><option value="">Todas las categorías</option>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Producto <select aria-label="Producto de contratos del año" value={product} onChange={e => setProduct(e.target.value)}><option value="">Todos los productos</option>{products.map(p => <option key={p.product}>{p.product}</option>)}</select></label>
    </>} cols={[
      { key: 'clientName', label: 'Cliente', render: row => <><b>{row.clientName}</b><div className="small muted">{row.clientCode}</div>{row.contracts.some(k => k.costInDraxtonGroup) && <a href="#draxton" className="small">coste en bloque Draxton (grupo)</a>}</> },
      { key: 'contractCount', label: 'Contratos únicos', n: true }, ...columns<PublishedClient>(),
    ]} totals={rows => totals(model, rows.flatMap(c => c.contracts))} expand={client => <><h3>{client.clientName} · contratos del acumulado</h3><ContractTable model={model} contracts={client.contracts} label={`Contratos anuales ${client.clientCode}`} /><details className="fold"><summary>Importes de los contratos seleccionados por mes</summary><div className="foldbody"><Months rows={client.monthly} label={`Meses cliente ${client.clientCode}`} /></div></details></>} />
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
  return <>{view === 'productos' ? <Products model={model} /> : view === 'clientes' ? <Clients model={model} /> : <Draxton model={model} />}<StructureGroupPanel report={model.structure} period={`${model.year}-12`} annual />{view !== 'draxton' && model.documentary && <DocumentaryStructurePanel presentation={model.documentary} period={`${model.year}-12`} annual />}{view === 'clientes' && model.annualServices && <AnnualServicesPanel services={model.annualServices} />}{view !== 'draxton' && model.classificationAnnual && <AnnualRegistryPanel registry={model.classificationAnnual} />}</>;
}
