'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { IoShell, Kpis, Note, TopBar, monthLabel } from '@/components/io-ui/kit';
import type { FastSummary, FastMaterial } from '@/lib/rentabilidad/fast-summary';
import type { CostReview } from '@/lib/rentabilidad/cost-review';
import CostReviewPanel, { CostReviewLink } from './CostReviewPanel';
import CompactBusinessSummary, { COMPACT_SUMMARY_COLUMNS, type CompactSummaryRow } from './CompactBusinessSummary';
import { summaryValue, summaryMetricClass, summaryZeroMetric } from './summary-format';
import PeriodModeSelector from './PeriodModeSelector';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import InvoiceMissingPanel from './InvoiceMissingPanel';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

export const SUMMARY_PLAIN_UI_STYLES = `.io-ui .summary-plain-kpis .kpis{grid-template-columns:repeat(4,minmax(0,1fr))}.io-ui .summary-plain-intro{padding-block:10px;margin-block:0}.io-ui .summary-plain-kpis .kpi .s{white-space:normal}@media(max-width:760px){.io-ui .summary-plain-kpis .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.io-ui .summary-plain-kpis .kpi .v{font-size:20px}}`;

const StructureGroupPanel = dynamic(() => import('./StructureGroupPanel'), { loading: () => <p role="status">Cargando costes de estructura…</p> });

function DeferredSummaryDetails({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className="fold" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{title}</summary>{open && <div className="foldbody">{children}</div>}
  </details>;
}

const LegacyClient = dynamic(() => import('./RentabilidadClient'), { loading: () => <p role="status">Cargando el detalle…</p> });
const labels: Record<string, string> = {
  IO_TELECOM: 'IO telecom', DRAXTON_RECURRENTE: 'Draxton recurrente',
  INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos', IT_EXTERNO: 'IT fuera de Draxton',
  MAYORISTA: 'Mayorista', SIN_CLASIFICAR: 'Sin clasificar', TOTAL: 'Total · incluye sin clasificar',
  PUENTE_CONCILIACION: 'Ajuste de conciliación', INSTALACIONES_DRAXTON: 'Instalaciones Draxton',
  INSTALACIONES_RESTO: 'Instalaciones resto de clientes',
};
const detailFields = [
  ...COMPACT_SUMMARY_COLUMNS,
  ['weightPct', 'Peso %'], ['weightInBlockPct', 'Peso dentro del bloque %'],
  ['knownCost', 'Coste conocido'], ['estimatedCost', 'Coste estimado · no documentado'],
  ['marginIncome', 'Ingreso usado en margen'], ['excludedMarginIncome', 'Ingreso excluido del margen'],
  ['personal', 'Personal agregado'],
] as const;
const format = (v: unknown, field = '') => summaryValue(v, field, 2);
const compactFormat = (v: unknown, field = '') => summaryValue(v, field);
type SummaryMetric = FastSummary['selected']['total'] & { summaryCostPart?: boolean };
function status(row: SummaryMetric) {
  if (row.provisional) return row.cost === null ? 'Pendiente: falta confirmar el coste' : 'Estimado: hay costes pendientes';
  if (row.status === 'OBSERVADO_NO_CONSOLIDABLE') return 'Pendiente de conciliar';
  if (row.status === 'ESTIMADO') return 'Estimado: falta confirmar el coste';
  if (row.status === 'PENDIENTE') return 'Pendiente: faltan datos';
  if (row.income === null || row.cost === null || row.margin === null) return 'Pendiente: faltan datos';
  if (row.personal === null || row.afterPersonal === null) return 'Pendiente: falta el coste de personal';
  return 'Real: importes confirmados';
}
function Material({ value }: { value: FastMaterial | null }) {
  if (!value) return <p className="small">Material pendiente de confirmar. La falta de datos no significa coste cero.</p>;
  return <div className="small" aria-label="Material agregado"><b>Material · se muestra aparte, no se suma de nuevo al coste</b>
    <p>Conocido {format(value.knownMaterial)} · coste completo {format(value.fullMaterialCost)} · margen tras material sin personal {format(value.marginAfterMaterial)} · cobertura {format(value.coverage, 'weightPct')}</p>
    <p>{value.pendingCount} pendientes · {value.completeCount} completos · {value.outsidePilotDocumentCount} documentos fuera del alcance revisado · {value.blockDocumentCount} documentos del bloque. {value.materialComplete ? 'Material confirmado en este grupo.' : 'Material incompleto: no representa el resultado de la empresa.'}</p>
  </div>;
}
function MetricDetail({ row }: { row: SummaryMetric }) {
  return <div className="small">
    <p><span className="pill mod">{status(row)}</span>{row.costStatus && <> · {row.costStatus === 'MANUAL' ? 'Coste revisado manualmente' : row.costStatus === 'DOCUMENTAL' ? 'Coste documentado' : row.costStatus === 'ESTIMADO' ? 'Coste estimado, no documentado' : 'Coste pendiente'}</>}</p>
    <dl>{detailFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(row[field], field)}{field === 'personal' && row.personalEstimated && ' · Personal estimado'}{field === 'knownCost' && row.costCoverageComplete === false && ' · parcial · no es coste completo'}</dd></div>)}</dl>
    {row.excludedMarginBlocks?.map(block => <p key={block.id}>{labels[block.id]}: {format(block.income)} excluido del margen · coste pendiente</p>)}
    {row.draxtonTelecomSubgroups?.map(subgroup => <p key={subgroup.id}>{subgroup.label}: {format(subgroup.income)} · incluido en el bloque, no adicional</p>)}
  </div>;
}
function summaryRow(row: SummaryMetric): CompactSummaryRow<SummaryMetric> {
  const wholesaleParts: CompactSummaryRow<SummaryMetric>[] | undefined = row.id === 'MAYORISTA' ? ([
    ['MAYORISTA_CONOCIDO', 'Coste documentado / manual', 'knownCost'],
    ['MAYORISTA_ESTIMADO', 'Coste estimado (92 %)', 'estimatedCost'],
  ] as const).map(([id, label, field]) => ({
    id, label, metric: { ...row, summaryCostPart: true, income: null, cost: row[field], margin: null, marginPct: null, personal: null, afterPersonal: null, afterPersonalMarginPct: null },
    detail: <p className="small">{label}: {format(row[field])}. Importe incluido en Mayorista, no adicional. No se reparte por proveedor sin evidencia; las demás columnas no aplican a una parte del coste.</p>,
  })) : undefined;
  return {
    id: row.id, label: labels[row.id] ?? 'Otros ingresos y costes', metric: row, total: row.id === 'TOTAL',
    detail: <><MetricDetail row={row} />{row.installationSubgroups?.length ? <p className="small muted">Instalaciones Draxton + Instalaciones resto de clientes = Instalaciones y proyectos. Los subgrupos están incluidos en el bloque; no se suman otra vez al consolidado.</p> : null}</>,
    subgroups: row.installationSubgroups?.map(summaryRow) ?? wholesaleParts,
  };
}
/** API preservada: una única proyección pública, tanto mes como acumulado. */
export function FastSummaryTables({ summary, annualOnly = false }: { summary: FastSummary; annualOnly?: boolean }) {
  return <>{([
    ['Mes seleccionado', summary.selected, summary.selectedMaterial],
    [`Acumulado enero–${summary.ytd.closedThrough ?? summary.period}`, summary.ytd, summary.ytdMaterial],
  ] as const).filter((_, index) => !annualOnly || index === 1).map(([title, period, material], index) => {
    const content = <section className="panel" key={title}>
    <h2>{title}</h2>
    {period.periodState?.state === 'ABIERTO' && <p role="status"><strong>Mes abierto.</strong> Margen y resultado pendientes; los costes disponibles no indican una pérdida definitiva.</p>}
    <CompactBusinessSummary<SummaryMetric> deferDetails label={title} rows={[...period.blocks, period.unclassified, period.total].map(summaryRow)} value={(row, field) => row?.summaryCostPart && field !== 'cost' ? '—' : compactFormat(row?.[field], field)} classForValue={summaryMetricClass} zero={summaryZeroMetric} />
    <p className="small">Incluye costes pendientes y estimados. La falta de datos no significa cero.</p>
    <DeferredSummaryDetails title="Ver material y conciliación">
      <Material value={material} />
      <p className="small">Conciliación fiscal pendiente. {period.reconciliation.overlap === 'VERIFIED_DISJOINT' ? 'Se ha comprobado que no hay ingresos duplicados entre los grupos.' : 'Falta comprobar si hay ingresos duplicados entre los grupos.'} Diferencia con el libro de facturas: {format(period.reconciliation.ledgerToAnalyticalDifference)}. Los ingresos con coste pendiente se muestran, pero no se incluyen en el margen. La falta de datos no significa cero.</p>
      <p className="small">El margen y su porcentaje usan sólo los ingresos con coste confirmado, no toda la facturación. Se mantienen los importes negativos, los grupos incluidos y el personal estimado. No es cierre fiscal ni beneficio definitivo.</p>
      {period.periodState && <p className="small">{period.periodState.state === 'ABIERTO' ? 'Mes abierto' : 'Acumulado de meses cerrados'} · datos a {period.periodState.asOf}.</p>}
      {period.bridge && <><h3>Ajuste de conciliación · no se suma al total</h3><MetricDetail row={period.bridge} /><dl>{COMPACT_SUMMARY_COLUMNS.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(period.bridge?.[field], field)}</dd></div>)}</dl></>}
    </DeferredSummaryDetails>
    {summary.structure && <DeferredSummaryDetails title="Ver costes de estructura"><StructureGroupPanel report={summary.structure} period={period.month ?? summary.period} annual={annualOnly} /></DeferredSummaryDetails>}
  </section>;
    return !annualOnly && index === 1 ? <DeferredSummaryDetails key={title} title="Ver acumulado del año">{content}</DeferredSummaryDetails> : content;
  })}</>;
}
/** The first SSR contains only this public DTO. No legacy fetch until an explicit view/action/hash. */
export default function FastSummaryClient({ initialSummary, costReview, publicationStatus, publicationReadOnly = false }: { initialSummary: FastSummary; costReview?: CostReview | null; publicationStatus?: DerivedPublicationStatus; publicationReadOnly?: boolean }) {
  const [legacyView, setLegacyView] = useState<any>('resumen');
  const [legacy, setLegacy] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const period = initialSummary.period;
  const pending = useRef<Promise<void> | null>(null), loaded = useRef<any>(null), desiredView = useRef<string | null>('resumen');
  function showSummary() {
    desiredView.current = null; setLegacy(null); setLegacyView('resumen');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#resumen`);
  }
  async function open(view: string) {
    desiredView.current = view; setLegacyView(view); setError('');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${view}`);
    if (loaded.current) { setLegacy(loaded.current); return; }
    if (pending.current) return pending.current;
    setBusy(true);
    pending.current = (async () => {
      try {
        const response = await fetch(`/api/admin/rentabilidad?${new URLSearchParams({ month: period, mode: 'real' })}`, { cache: 'no-store', credentials: 'same-origin' });
        const data = await response.json(); if (!response.ok) throw Error('No se pudo cargar el detalle. Comprueba el acceso y vuelve a intentarlo.');
        loaded.current = data;
        if (desiredView.current !== null) { setLegacyView(desiredView.current); setLegacy(data); }
      } catch (e) { setError((e as Error).message); } finally { pending.current = null; setBusy(false); }
    })();
    return pending.current;
  }
  useEffect(() => { const hash = window.location.hash.slice(1); if (['productos', 'clientes', 'meses', 'alertas', 'excel', 'imputaciones', 'draxton', 'reglas', 'estado'].includes(hash)) void open(hash); }, []);
  if (legacy) return <LegacyClient initialReport={legacy} initialView={legacyView} costReview={costReview} publicationReadOnly={publicationReadOnly} />;
  const total = initialSummary.selected.total;
  return <IoShell>
    <style>{SUMMARY_PLAIN_UI_STYLES}</style>
    <TopBar eyebrow="Rentabilidad" controls={<>
      <label>Mes <input type="month" aria-label="Mes del resumen" defaultValue={period} min={`${period.slice(0, 4)}-01`} max={`${period.slice(0, 4)}-12`} onChange={e => { if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month: e.target.value, mode: 'real' })}`); }} /></label>
      <PeriodModeSelector month={period} />
      <a className="btn" href={`/admin/rentabilidad?month=${period}&mode=contratado`}>Contratado</a>
      <button type="button" className="btn" onClick={() => void open('resumen')}>Acciones del mes</button>
    </>} tabs={<nav className="tabs" aria-label="Vistas">
      <a href="#resumen" aria-current={legacyView === 'resumen' ? 'page' : undefined} onClick={e => { e.preventDefault(); showSummary(); }}>Resumen</a>
      {[
        ['productos', 'Por producto'], ['clientes', 'Por cliente'], ['meses', 'Mes a mes'],
        ['alertas', 'Alertas'], ['excel', 'Comparar con Excel'], ['imputaciones', 'Reglas de imputación'],
        ['draxton', 'Draxton (grupo)'], ['estado', 'Estado'],
      ].map(([view, label]) => <a key={view} href={`#${view}`} aria-current={legacyView === view ? 'page' : undefined} onClick={e => { e.preventDefault(); void open(view); }}>{label}</a>)}
      <a href={`/admin/rentabilidad/conciliacion?month=${period}`}>Conciliación por proveedor</a>
      {costReview && <CostReviewLink />}
    </nav>}>
      <p className="wrap summary-plain-intro">Consulta los ingresos, costes y resultados del mes. Elige un mes y abre una fila para ver su detalle.</p>
      <div className="summary-plain-kpis"><Kpis items={[
        { label: 'Facturación', value: compactFormat(total.income), sub: `${monthLabel(period)} · incluye sin clasificar` },
        { label: 'Coste', value: compactFormat(total.cost), sub: 'Mes seleccionado' },
        { label: 'Margen', value: compactFormat(total.margin), sub: 'Antes de personal' },
        { label: 'Después de personal', value: compactFormat(total.afterPersonal), sub: 'Mes seleccionado' },
      ]} /></div>
    </TopBar>
    <main className="wrap"><section className="view" aria-label="Resumen de rentabilidad">
      {costReview && <CostReviewPanel review={costReview} deferBody />}
      <DerivedPublicationNotice publicationStatus={publicationStatus} readOnly={publicationReadOnly} />
      <InvoiceMissingPanel period={period} compact />
      {busy && <Note><span role="status">Cargando el detalle. El resumen sigue disponible.</span></Note>}{error && <Note tone="bad"><span role="alert">No se pudo cargar el detalle.</span> <button type="button" className="btn" onClick={() => void open(legacyView)}>Volver a intentar</button></Note>}
      <div className="row" style={{ justifyContent: 'space-between' }}><h1>Rentabilidad · {monthLabel(period)}</h1><span className="pill mod">Provisional · incluye estimaciones</span></div>
      <FastSummaryTables summary={initialSummary} />
      <details className="fold"><summary>Ver documentos y origen de los datos</summary><div className="foldbody">
        <p className="small">El detalle muestra los documentos que respaldan estas cifras, según tus permisos.</p>
        <button type="button" className="btn" onClick={() => void open('resumen')}>Abrir documentos y detalle</button>
      </div></details>
    </section></main>
  </IoShell>;
}
