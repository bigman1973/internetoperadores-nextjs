import type { ReportInput } from '@/lib/m11/report-model';
import { MARGIN_ALERT_LABELS, type MarginAlert, type MarginAlertCandidate, type MarginAlertFilters } from '@/lib/rentabilidad/m8-margin-alerts';
import type { Report, Row } from './view-model';

export const M8_MARGIN_PAGE_SIZE = 25;
type PanelReportData = Omit<ReportInput, 'printedBy' | 'generatedAt' | 'audience'>;
export type MarginPanelReportInput = {
  report: Report | null;
  candidates: readonly MarginAlertCandidate[];
  /** Exact rows of the mounted table, already filtered and paginated by the panel. */
  visible: readonly MarginAlert[];
  filters: MarginAlertFilters;
  page: number;
};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const blockedState = (row: Row) => row.loading === true || Boolean(row.error) || row.pending === true
  || row.partial === true || row.provisional === true || row.incomePending === true || row.costPending === true
  || row.pendingCost === true || row.billingPending === true
  || row.incomeCoverageComplete === false || row.costCoverageComplete === false
  || [row.status, row.state].some(state => ['PENDIENTE', 'PROVISIONAL', 'ERROR', 'LOADING', 'INCOMPLETO', 'ABIERTO'].includes(state));

/** Presentation only: no financial reconstruction, IO or authorization cache.
 * summary.month.pending=false is the existing monthly acknowledgement, not an
 * invented complete flag. It never overrides another published coverage gap.
 * Empty candidates are not an accredited empty census. Estimated != partial.
 */
export function buildM8MarginPanelReport({ report, candidates, visible, filters, page }: MarginPanelReportInput): PanelReportData | null {
  if (!report || !report.period || !['real', 'contratado'].includes(report.mode)
    || blockedState(report) || !report.summary?.month || report.summary.month.pending !== false
    || blockedState(report.summary.month) || report.publicationStatus?.pending === true) return null;
  const consolidated = report.summary.consolidated;
  if (consolidated && (blockedState(consolidated) || consolidated.gaps?.length > 0)) return null;
  // Honor the current period's published flags if the DTO includes business blocks;
  // never use YTD/other months as evidence for this month or export their details.
  const blocks = report.businessBlocks;
  if (blocks) {
    const selected = blocks.selected?.month === report.period ? blocks.selected
      : Array.isArray(blocks.months) ? blocks.months.find((row: Row) => row.month === report.period) : null;
    if (!selected || !selected.total || selected.periodState?.state === 'ABIERTO' || blockedState(selected.total)
      || selected.total.incomeCoverageComplete !== true || selected.total.costCoverageComplete !== true) return null;
  }
  if (!candidates.length || candidates.some(row => row.partial === true || row.marginEligible === false
    || row.period !== report.period || ![row.income, row.cost, row.margin, row.marginPct].every(finite))) return null;
  if (!Number.isInteger(page) || page < 0 || visible.length > M8_MARGIN_PAGE_SIZE
    || visible.some(row => row.partial === true || row.marginEligible === false
      || row.period !== report.period || ![row.income, row.cost, row.margin, row.marginPct].every(finite))) return null;

  return {
    title: 'Alertas de margen · clientes y servicios',
    kind: 'client-profitability',
    allowClientVersion: false,
    filters: [
      `Periodo: ${filters.period || report.period}`,
      `Modo: ${report.mode === 'contratado' ? 'contratado' : 'facturado'}`,
      `Ámbito: ${filters.scope === 'cliente' ? 'Clientes' : filters.scope === 'servicio' ? 'Servicios' : 'Clientes y servicios'}`,
      `Tipo: ${filters.type ? MARGIN_ALERT_LABELS[filters.type] : 'Todos los tipos'}`,
      `Cliente: ${filters.client || 'Todos'}`,
      `Servicio / contrato: ${filters.service || 'Todos'}`,
      `Página: ${page + 1} · máximo ${M8_MARGIN_PAGE_SIZE} filas`,
      `Alcance: sólo página visible · ${visible.length} filas · sin otras páginas ni detalles ocultos`,
    ],
    sections: [
      { title: 'Alertas de revisión · sin reparación automática', sensitivity: 'internal', text: [
        'Margen negativo o inferior al 5 %, coste sin venta y venta sin coste: avisos de revisión, no confirmación de ausencia documental. Sólo consulta, sin reparación automática.',
        'Cifras del informe mensual, antes de personal y estructura. Clientes y servicios son ámbitos distintos: no se suman entre sí.',
        'Sólo el mes cargado y la página visible con los filtros actuales; no se incluyen otras páginas, otras tablas ni detalles cerrados.',
      ] },
      { title: 'Pendientes y estimaciones', sensitivity: 'internal', text: [
        'Pendiente no significa cero. Los márgenes ausentes o excluidos no se reconstruyen. La exportación se bloquea si el informe o cualquier candidato es parcial, pendiente o no verificable, aunque no coincida con los filtros.',
        'Estimado / no real y coste proporcional conservan su etiqueta por fila; una estimación sin datos pendientes no se convierte en dato real ni acredita cierre.',
        ...(visible.length ? [] : ['Sin alertas que coincidan con los filtros en los datos disponibles. Esto no acredita cobertura completa de costes. El conjunto evaluable no está vacío; el resultado visible filtrado es de cero filas.']),
      ] },
    ],
    tables: [{
      title: 'Clientes y servicios con alertas de margen',
      columns: [
        { key: 'scope', label: 'Ámbito', sensitivity: 'internal' },
        { key: 'client', label: 'Cliente', sensitivity: 'internal' },
        { key: 'service', label: 'Servicio / contrato', sensitivity: 'internal' },
        { key: 'period', label: 'Periodo', sensitivity: 'internal' },
        { key: 'income', label: 'Ingreso', sensitivity: 'internal' },
        { key: 'cost', label: 'Coste', sensitivity: 'internal' },
        { key: 'margin', label: 'Margen €', sensitivity: 'internal' },
        { key: 'marginPct', label: 'Margen %', sensitivity: 'internal' },
        { key: 'typeSource', label: 'Tipo / fuente', sensitivity: 'internal' },
        { key: 'consultation', label: 'Consulta', sensitivity: 'internal' },
      ],
      rows: visible.map(row => ({
        scope: row.scope === 'cliente' ? 'Cliente' : 'Servicio',
        client: [row.clientName, ...(row.clientCode ? [`Código ${row.clientCode}`] : [])].join('\n'),
        service: [row.service ?? 'Todos sus servicios', ...(row.contractCode ? [`Contrato ${row.contractCode}`] : [])].join('\n'),
        period: row.period,
        income: row.income, cost: row.cost, margin: row.margin, marginPct: row.marginPct,
        typeSource: [...row.types.map(type => MARGIN_ALERT_LABELS[type]), row.estimated ? 'Estimado / no real' : 'Datos del informe', row.source].join('\n'),
        consultation: row.contractCode || row.scope === 'cliente' ? 'Ver clientes' : 'Ver productos',
      })),
    }],
  };
}
