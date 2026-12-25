'use client';

import { useMemo, useState } from 'react';
import { usePanelReport } from '@/components/admin/m11/PanelReports';
import { buildM8MarginPanelReport, M8_MARGIN_PAGE_SIZE } from './m8-margin-panel-report';
import {
  buildMarginAlerts, filterMarginAlerts, knownMarginAmount, MARGIN_ALERT_LABELS,
  type MarginAlertCandidate, type MarginAlertFilters, type MarginAlertScope, type MarginAlertType,
} from '@/lib/rentabilidad/m8-margin-alerts';
import { clientPresentation, contractPresentation } from './contract-selection';
import { rowTotals, zoomCustomerInvoicesForMonth } from './io-model';
import { array, type Report, type Row } from './view-model';
import { clientCostInDraxtonGroup, contractCostInDraxtonGroup, hasProportionalCost, PROPORTIONAL_COST_LABEL } from './product-cost-attribution';

const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim()
  : typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
const pending = (row: Row) => row.pending === true || row.pendingCost === true || row.costPending === true
  || row.pendingProvider === true || row.status === 'PENDIENTE' || row.estado === 'PENDIENTE';
const money = (value: number | null) => value === null ? 'Pendiente'
  : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(value);
const percent = (value: number | null) => value === null ? 'Pendiente'
  : `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 }).format(value)} %`;

/** Adaptador de presentación: reutiliza los lectores PUROS de la tabla existente.
 * No cambia los DTO, cantidades, reglas, cálculos ni fuentes. Sólo el mes recibido;
 * monthly contiene productos, no un censo histórico de clientes/contratos. */
export function marginAlertCandidatesOf(report: Report): MarginAlertCandidate[] {
  const mode = report.mode === 'contratado' ? 'contratado' : 'real';
  const clients = array(report.clients), result: MarginAlertCandidate[] = [];
  const clientByCode = new Map(clients.filter(client => text(client.clientCode) !== null).map(client => [text(client.clientCode)!, client]));
  const invoiceZoom = mode === 'real' && (Array.isArray(array(report.products).find(p => p.product === 'Zoom')?.customerInvoices)
    || Array.isArray(array(array(report.monthly).find(m => m.month === report.period)?.products).find(p => p.product === 'Zoom')?.customerInvoices));
  const seenServices = new Set<string>();
  const serviceCandidate = (contract: Row, client?: Row, index = 0) => {
    if (invoiceZoom && contract.product === 'Zoom' || contractCostInDraxtonGroup(report, contract, mode)) return;
    const clientCode = text(contract.clientCode) ?? text(client?.clientCode);
    const contractCode = text(contract.contractCode);
    const key = JSON.stringify([clientCode, contractCode ?? `sin-codigo-${index}`]);
    if (seenServices.has(key)) return;
    seenServices.add(key);
    const t = contractPresentation(contract, mode);
    const validatedZeroCost = t.costBasis === 'VALIDATED_ZERO';
    // A legacy pending/hasCost=false zero is not documentary cost zero.
    const unresolvedZero = !validatedZeroCost && t.displayedCost === 0 && t.costEst === 0
      && (pending(contract) || contract.hasCost === false && contract.pendingCost !== false);
    const income = contract.incomePending === true ? null : knownMarginAmount(t.income);
    const cost = unresolvedZero ? null : knownMarginAmount(t.displayedCost);
    const proportional = hasProportionalCost(contract);
    result.push({ key: `servicio:${key}`, scope: 'servicio', period: report.period,
      clientCode, clientName: text(contract.clientName) ?? text(client?.clientName) ?? 'Cliente sin identificar',
      service: [text(contract.product), text(contract.tariff)].filter(Boolean).join(' · ') || 'Servicio sin identificar',
      contractCode, income, cost, margin: knownMarginAmount(t.margin), marginPct: knownMarginAmount(t.marginPct),
      estimated: t.estimated || proportional, partial: pending(contract) || t.costBasis === 'NO_MATRIX' || t.costBasis === 'PENDING',
      validatedZeroCost, marginEligible: income !== null && cost !== null,
      source: proportional ? `Informe mensual · contrato · ${PROPORTIONAL_COST_LABEL}` : 'Informe mensual · contrato',
    });
  };
  for (const [index, client] of clients.entries()) {
    const contracts = array(client.contracts);
    contracts.forEach((contract, i) => serviceCandidate(contract, client, i));
    // Do not advertise individual group costs or reconstruct a customer's Zoom
    // aggregate from invoice/customer names. The native invoice rows stay separate.
    if (clientCostInDraxtonGroup(report, client, mode) || invoiceZoom && contracts.some(k => k.product === 'Zoom')) continue;
    const presentation = contracts.length ? clientPresentation(client, mode) : null;
    const t = presentation ?? rowTotals(client, mode);
    const validatedZeroCost = contracts.length > 0 && contracts.every(k => contractPresentation(k, mode).costBasis === 'VALIDATED_ZERO');
    const unresolvedZero = !validatedZeroCost && t.cost === 0 && t.costEst === 0
      && (pending(client) || contracts.some(k => {
        const p = contractPresentation(k, mode);
        return p.displayedCost === null || p.displayedCost === 0 && pending(k);
      }));
    const income = client.incomePending === true ? null : knownMarginAmount(t.income);
    const cost = unresolvedZero ? null : knownMarginAmount(t.cost);
    const clientCode = text(client.clientCode);
    const proportional = hasProportionalCost(client);
    result.push({ key: `cliente:${clientCode ?? `sin-codigo-${index}`}`, scope: 'cliente', period: report.period,
      clientCode, clientName: text(client.clientName) ?? 'Cliente sin identificar', service: null, contractCode: null,
      income, cost, margin: knownMarginAmount(t.margin), marginPct: knownMarginAmount(t.marginPct),
      estimated: t.estimated || proportional,
      partial: pending(client) || !!presentation && (presentation.pendingCosts > 0 || presentation.missingMatrix > 0 || presentation.incomePending > 0),
      validatedZeroCost, marginEligible: income !== null && cost !== null,
      source: proportional ? `Informe mensual · cliente · ${PROPORTIONAL_COST_LABEL}` : 'Informe mensual · cliente',
    });
  }
  // Some reports expose only top-level contracts. Never count the same row twice;
  // nested presentation (including reconciliation metadata) has precedence.
  array(report.contracts).forEach((contract, index) => serviceCandidate(contract,
    clientByCode.get(text(contract.clientCode) ?? ''), index));
  if (invoiceZoom) zoomCustomerInvoicesForMonth(report).forEach((allocation, index) => {
    const sale = allocation.sale, customer = text(allocation.customer) ?? 'Cliente sin identificar';
    result.push({ key: `zoom:${sale?.id ?? (allocation.purchases.map(p => p.sourceId).join('|') || String(index))}`,
      scope: 'servicio', period: allocation.destinationMonth, clientCode: null, clientName: customer,
      service: `Zoom${sale ? ` · ${sale.number}` : ' · compra sin venta'}`, contractCode: null,
      income: sale ? knownMarginAmount(allocation.income) : null, cost: knownMarginAmount(allocation.cost),
      margin: sale ? knownMarginAmount(allocation.margin) : null,
      // This DTO may not expose a percentage. Do not calculate a new denominator.
      marginPct: knownMarginAmount((allocation as typeof allocation & { marginPct?: number }).marginPct),
      estimated: allocation.status === 'ESTIMADO', partial: allocation.status === 'PENDIENTE',
      source: 'Informe mensual · Zoom por cliente/factura, no mensualizado',
    });
  });
  return result;
}

type Props = { report: Report | null; initialFilters?: MarginAlertFilters };
const PAGE_SIZE = M8_MARGIN_PAGE_SIZE;
/** No mutations, fetches, server actions, forms or automatic persistence. */
export default function MarginAlertsPanel({ report, initialFilters = {} }: Props) {
  const candidates = useMemo(() => report ? marginAlertCandidatesOf(report) : [], [report]);
  const alerts = useMemo(() => buildMarginAlerts(candidates), [candidates]);
  const [filters, setFilters] = useState<MarginAlertFilters>(initialFilters);
  const [page, setPage] = useState(0);
  const period = report?.period ?? '';
  const rows = useMemo(() => filterMarginAlerts(alerts, { ...filters, period: filters.period || period }), [alerts, filters, period]);
  const lastPage = Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1), visiblePage = Math.min(page, lastPage);
  const visible = useMemo(() => rows.slice(visiblePage * PAGE_SIZE, (visiblePage + 1) * PAGE_SIZE), [rows, visiblePage]);
  const panelReport = useMemo(() => buildM8MarginPanelReport({ report, candidates, visible, filters, page: visiblePage }), [report, candidates, visible, filters, visiblePage]);
  usePanelReport(panelReport);
  const change = (next: Partial<MarginAlertFilters>) => { setFilters(current => ({ ...current, ...next })); setPage(0); };
  const unknownMargin = candidates.filter(row => row.partial || row.income === null || row.cost === null || row.margin === null || row.marginEligible === false).length;
  if (!report) return <section className="panel" aria-label="Alertas de margen por cliente y servicio"><h2>Alertas de margen · clientes y servicios</h2><p role="status">Exportación bloqueada: informe no disponible o en carga. Pendiente no significa cero.</p></section>;
  return <section className="panel" aria-label="Alertas de margen por cliente y servicio" style={{ marginBottom: 18 }}>
    <div className="row" style={{ justifyContent: 'space-between' }}><h2>Alertas de margen · clientes y servicios</h2><span className="pill">Solo consulta</span></div>
    <p className="help">Margen negativo o inferior al 5 %, coste sin venta y venta sin coste. Usa las cifras del informe mensual ({report.mode === 'contratado' ? 'contratado' : 'facturado'}), antes de personal y estructura. Clientes y servicios son ámbitos distintos: no se suman entre sí.</p>
    <p className="small muted">Pendiente no significa cero. Los márgenes ausentes o excluidos no se reconstruyen; los ceros de coste acreditados no generan una venta pendiente de coste. Los importes estimados, proporcionales o parciales se indican por fila. Coste sin venta / venta sin coste son avisos de revisión, no una confirmación de ausencia documental.</p>
    <div className="row" style={{ flexWrap: 'wrap', alignItems: 'end', marginBottom: 12 }}>
      <label className="small">Ámbito<select className="f" aria-label="Ámbito de las alertas" value={filters.scope ?? ''} onChange={event => change({ scope: event.target.value as MarginAlertScope | '' })}><option value="">Clientes y servicios</option><option value="cliente">Clientes</option><option value="servicio">Servicios</option></select></label>
      <label className="small">Tipo<select className="f" aria-label="Tipo de alerta de margen" value={filters.type ?? ''} onChange={event => change({ type: event.target.value as MarginAlertType | '' })}><option value="">Todos los tipos</option>{Object.entries(MARGIN_ALERT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="small">Cliente<input className="f" aria-label="Filtrar alertas por cliente" placeholder="Nombre o código" value={filters.client ?? ''} onChange={event => change({ client: event.target.value })} /></label>
      <label className="small">Servicio<input className="f" aria-label="Filtrar alertas por servicio" placeholder="Servicio o contrato" value={filters.service ?? ''} onChange={event => change({ service: event.target.value })} /></label>
      <label className="small">Periodo<select className="f" aria-label="Periodo de las alertas" value={filters.period || report.period} onChange={event => change({ period: event.target.value })}><option value={report.period}>{report.period}</option></select></label>
      <button type="button" className="btn small" onClick={() => { setFilters({}); setPage(0); }}>Limpiar filtros</button>
    </div>
    <p className="small" role="status" aria-live="polite">{candidates.length ? `${rows.length} filas de alerta en los datos disponibles` : 'Detalle no disponible: total de alertas no verificable'} · periodo {report.period}{unknownMargin > 0 ? ` · ${unknownMargin} filas del informe sin margen verificable completo` : ''}.</p>
    {!panelReport && <p className="small muted" role="status">Exportación bloqueada: el informe mensual no acredita datos completos o hay candidatos pendientes, parciales o con cifras no verificables, incluso fuera de los filtros. Un detalle vacío no acredita cero alertas. Pendiente no significa cero.</p>}
    <div className="tablewrap"><table aria-label="Clientes y servicios con alertas de margen"><thead><tr><th>Ámbito</th><th>Cliente</th><th>Servicio / contrato</th><th>Periodo</th><th className="n">Ingreso</th><th className="n">Coste</th><th className="n">Margen €</th><th className="n">Margen %</th><th>Tipo / fuente</th><th>Consulta</th></tr></thead><tbody>
      {visible.map(row => <tr key={`${row.period}:${row.scope}:${row.key}`}>
        <td>{row.scope === 'cliente' ? 'Cliente' : 'Servicio'}</td>
        <td style={{ whiteSpace: 'normal', minWidth: 150 }}>{row.clientName}{row.clientCode && <div className="small muted">Código {row.clientCode}</div>}</td>
        <td style={{ whiteSpace: 'normal', minWidth: 145 }}>{row.service ?? 'Todos sus servicios'}{row.contractCode && <div className="small muted">Contrato {row.contractCode}</div>}</td>
        <td>{row.period}</td><td className="n">{money(row.income)}</td><td className="n">{money(row.cost)}</td>
        <td className="n" style={row.margin !== null && row.margin < 0 ? { color: 'var(--bad)' } : undefined}>{money(row.margin)}</td><td className="n">{percent(row.marginPct)}</td>
        <td style={{ whiteSpace: 'normal', minWidth: 190 }}>{row.types.map(type => <div key={type}>{MARGIN_ALERT_LABELS[type]}</div>)}<div className="small muted">{row.estimated ? 'Estimado / no real' : 'Datos del informe'}{row.partial ? ' · parcial / pendiente' : ''}</div><div className="small muted">{row.source}</div></td>
        <td><a href={row.contractCode || row.scope === 'cliente' ? '#clientes' : '#productos'}>{row.contractCode || row.scope === 'cliente' ? 'Ver clientes' : 'Ver productos'}</a></td>
      </tr>)}
      {!visible.length && <tr><td colSpan={10} className="empty">{candidates.length ? 'Sin alertas que coincidan con los filtros en los datos disponibles. Esto no acredita cobertura completa de costes.' : 'El informe no contiene detalle de clientes o servicios evaluable para este periodo. No se interpreta como cero alertas.'}</td></tr>}
    </tbody></table></div>
    {rows.length > PAGE_SIZE && <div className="row" style={{ justifyContent: 'end', marginTop: 10 }}><button type="button" className="btn small" disabled={visiblePage === 0} onClick={() => setPage(visiblePage - 1)}>Anterior</button><span className="small">Página {visiblePage + 1} de {lastPage + 1}</span><button type="button" className="btn small" disabled={visiblePage === lastPage} onClick={() => setPage(visiblePage + 1)}>Siguiente</button></div>}
    <p className="small muted" style={{ marginTop: 10 }}>Solo se evalúa el mes cargado. Para otro periodo, usa el selector de mes de Rentabilidad. No se consultan nuevas fuentes ni se reparte coste de proveedor o de Draxton (grupo) entre clientes; los servicios Zoom usan el detalle por factura si existe. Los enlaces abren las vistas de lectura existentes, según tus permisos.</p>
  </section>;
}
