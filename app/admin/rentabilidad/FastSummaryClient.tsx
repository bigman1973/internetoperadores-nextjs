'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { IoShell, Kpis, Note, TopBar, monthLabel } from '@/components/io-ui/kit';
import type { FastSummary, FastMaterial } from '@/lib/rentabilidad/fast-summary';
import CompactBusinessSummary, { COMPACT_SUMMARY_COLUMNS, type CompactSummaryRow } from './CompactBusinessSummary';
import { summaryValue, summaryMetricClass, summaryPercentTone, summaryZeroMetric } from './summary-format';
import PeriodModeSelector from './PeriodModeSelector';
import StructureGroupPanel from './StructureGroupPanel';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

const LegacyClient = dynamic(() => import('./RentabilidadClient'), { loading: () => <p>Cargando vistas de detalle…</p> });
const labels: Record<string, string> = {
  IO_TELECOM: 'IO telecom', DRAXTON_RECURRENTE: 'Draxton recurrente',
  INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos', IT_EXTERNO: 'IT fuera de Draxton',
  MAYORISTA: 'MAYORISTA', SIN_CLASIFICAR: 'Sin clasificar', TOTAL: 'TOTAL · incluye residual',
  PUENTE_CONCILIACION: 'Puente de conciliación', INSTALACIONES_DRAXTON: 'Instalaciones Draxton',
  INSTALACIONES_RESTO: 'Instalaciones resto de clientes',
};
const detailFields = [
  ...COMPACT_SUMMARY_COLUMNS,
  ['weightPct', 'Peso %'], ['weightInBlockPct', 'Peso dentro del bloque %'],
  ['knownCost', 'Coste conocido'], ['estimatedCost', 'Estimado · no real'],
  ['marginIncome', 'Ingreso usado en margen'], ['excludedMarginIncome', 'Ingreso excluido del margen'],
  ['personal', 'Personal agregado'],
] as const;
const format = (v: unknown, field = '') => summaryValue(v, field, 2);
const compactFormat = (v: unknown, field = '') => summaryValue(v, field);
type SummaryMetric = FastSummary['selected']['total'] & { summaryCostPart?: boolean };
function status(row: SummaryMetric) {
  if (row.provisional) return row.cost === null ? 'ESTIMADO/provisional · coste pendiente' : 'ESTIMADO/provisional · cobertura parcial';
  if (row.status === 'OBSERVADO_NO_CONSOLIDABLE') return 'Observado · conciliación pendiente';
  if (row.status === 'ESTIMADO') return 'Estimado · incompleto';
  if (row.status === 'PENDIENTE') return 'Pendiente · incompleto';
  if (row.income === null || row.cost === null || row.margin === null) return 'Pendiente · incompleto';
  if (row.personal === null || row.afterPersonal === null) return 'Incompleto · personal pendiente';
  return 'Real · fuentes del informe';
}
function Material({ value }: { value: FastMaterial | null }) {
  if (!value) return <p className="small">Material: detalle diferido. La ausencia del agregado no acredita coste cero ni material completo.</p>;
  return <div className="small" aria-label="Material agregado"><b>Material · separado, NO aditivo al coste anterior</b>
    <p>Conocido {format(value.knownMaterial)} · coste completo {format(value.fullMaterialCost)} · margen tras material sin personal {format(value.marginAfterMaterial)} · cobertura {format(value.coverage, 'weightPct')}</p>
    <p>{value.pendingCount} pendientes · {value.completeCount} completos · {value.outsidePilotDocumentCount} documentos fuera del piloto · {value.blockDocumentCount} documentos del bloque. {value.materialComplete ? 'Material acreditado en este ámbito.' : 'Material incompleto: no es margen de empresa.'}</p>
  </div>;
}
function MetricDetail({ row }: { row: SummaryMetric }) {
  return <div className="small">
    <p><span className="pill mod">{status(row)}</span>{row.costStatus && <> · {row.costStatus === 'MANUAL' ? 'MANUAL (Víctor)' : row.costStatus}</>}{row.costLabel && <> · {row.costLabel}</>}</p>
    <dl>{detailFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(row[field], field)}{field === 'personal' && row.personalEstimated && ' · Personal agregado ESTIMADO'}{field === 'knownCost' && row.costCoverageComplete === false && ' · parcial · no es coste completo'}</dd></div>)}</dl>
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
    id: row.id, label: labels[row.id] ?? row.label ?? row.id, metric: row, total: row.id === 'TOTAL',
    detail: <><MetricDetail row={row} />{row.installationSubgroups?.length ? <p className="small muted">Instalaciones Draxton + Instalaciones resto de clientes = Instalaciones y proyectos. Los subgrupos están incluidos en el bloque; no se suman otra vez al consolidado.</p> : null}</>,
    subgroups: row.installationSubgroups?.map(summaryRow) ?? wholesaleParts,
  };
}
/** API preservada: una única proyección pública, tanto mes como acumulado. */
export function FastSummaryTables({ summary, annualOnly = false }: { summary: FastSummary; annualOnly?: boolean }) {
  return <>{([
    ['Mes seleccionado', summary.selected, summary.selectedMaterial],
    [`Acumulado enero–${summary.ytd.closedThrough ?? summary.period}`, summary.ytd, summary.ytdMaterial],
  ] as const).filter((_, index) => !annualOnly || index === 1).map(([title, period, material]) => <section className="panel" key={title}>
    <h2>{title}</h2>
    {period.periodState?.state === 'ABIERTO' && <p role="status"><strong>Mes ABIERTO</strong> · {period.periodState.reason} Costes observados informativos; margen y resultado pendientes, no pérdida cerrada.</p>}
    <CompactBusinessSummary<SummaryMetric> label={title} rows={[...period.blocks, period.unclassified, period.total].map(summaryRow)} value={(row, field) => row?.summaryCostPart && field !== 'cost' ? '—' : compactFormat(row?.[field], field)} classForValue={summaryMetricClass} zero={summaryZeroMetric} />
    <details className="fold"><summary>Detalles · material y conciliación</summary><div className="foldbody">
      {material && <Material value={material} />}
      <p className="small">Conciliación fiscal: no acreditada. Solapamiento: {period.reconciliation.overlap === 'VERIFIED_DISJOINT' ? 'disjunto verificado' : 'pendiente'}. Diferencia libro/analítica {format(period.reconciliation.ledgerToAnalyticalDifference)}. El ingreso con coste pendiente permanece visible y excluido del margen; null nunca significa cero.</p>
      <p className="small">Partición provisional. El margen usa sólo el ingreso con coste acreditado; conserva ingresos pendientes, pesos con signo, subgrupos y bolsa de personal estimada. El porcentaje usa el ingreso incluido en margen, no el ingreso total. No es cierre fiscal ni beneficio definitivo.</p>
      {period.periodState && <p className="small">Estado del periodo: {period.periodState.state} · {period.periodState.reason} · corte {period.periodState.asOf}</p>}
      {period.bridge && <><h3>Puente de conciliación · no aditivo</h3><MetricDetail row={period.bridge} /><dl>{COMPACT_SUMMARY_COLUMNS.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{format(period.bridge?.[field], field)}</dd></div>)}</dl></>}
    </div></details>
    <StructureGroupPanel report={summary.structure} period={period.month ?? summary.period} annual={annualOnly || title.startsWith('Acumulado')} />
  </section>)}</>;
}
/** The first SSR contains only this public DTO. No legacy fetch until an explicit view/action/hash. */
export default function FastSummaryClient({ initialSummary, readOnly = true, publicationStatus, publicationReadOnly = false }: { initialSummary: FastSummary; readOnly?: boolean; publicationStatus?: DerivedPublicationStatus; publicationReadOnly?: boolean }) {
  const [legacyView, setLegacyView] = useState<any>('resumen');
  const [legacy, setLegacy] = useState<any>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const period = initialSummary.period;
  const pending = useRef<Promise<void> | null>(null), loaded = useRef<any>(null), desiredView = useRef<string | null>('resumen');
  const mounted = useRef(true), controller = useRef<AbortController | null>(null);
  function showSummary() {
    desiredView.current = null; setLegacy(null); setLegacyView('resumen');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#resumen`);
  }
  async function open(view: string) {
    desiredView.current = view; setLegacyView(view); setError('');
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${view}`);
    if (loaded.current) { setLegacy(loaded.current); return; }
    if (pending.current) return pending.current;
    setBusy(true); const abort = new AbortController(); controller.current = abort;
    pending.current = (async () => {
      try {
        const response = await fetch(`/api/admin/rentabilidad?${new URLSearchParams({ month: period, mode: 'real' })}`, { cache: 'no-store', credentials: 'same-origin', signal: abort.signal });
        const data = await response.json(); if (!response.ok) throw Error('No se pudo cargar el detalle. Comprueba el acceso y vuelve a intentarlo.');
        if (!mounted.current || abort.signal.aborted) return;
        loaded.current = { ...data, readOnly: readOnly || data.readOnly === true };
        if (desiredView.current !== null) { setLegacyView(desiredView.current); setLegacy(loaded.current); }
      } catch (e) { if (mounted.current && !abort.signal.aborted) setError((e as Error).message); }
      finally { pending.current = null; if (mounted.current) setBusy(false); }
    })();
    return pending.current;
  }
  useEffect(() => {
    mounted.current = true;
    const hash = window.location.hash.slice(1);
    if (['productos', 'clientes', 'meses', 'alertas', 'excel', 'imputaciones', 'draxton', 'reglas', 'estado'].includes(hash)) void open(hash);
    return () => { mounted.current = false; desiredView.current = null; controller.current?.abort(); };
  }, []);
  if (legacy) return <LegacyClient initialReport={legacy} initialView={legacyView} publicationReadOnly={publicationReadOnly} />;
  const total = initialSummary.selected.total;
  return <IoShell>
    <TopBar eyebrow="Rentabilidad · cinco bloques de negocio" controls={<>
      <label>Mes <input type="month" aria-label="Mes del resumen" defaultValue={period} min={`${period.slice(0, 4)}-01`} max={`${period.slice(0, 4)}-12`} onChange={e => { if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month: e.target.value, mode: 'real' })}`); }} /></label>
      <PeriodModeSelector month={period} />
      <a className="btn" href={`/admin/rentabilidad?month=${period}&mode=contratado`}>Contratado</a>
      <button type="button" className="btn" onClick={() => void open('resumen')}>Detalles / Excel</button>
    </>} tabs={<nav className="tabs" aria-label="Vistas">
      <a href="#resumen" aria-current={legacyView === 'resumen' ? 'page' : undefined} onClick={e => { e.preventDefault(); showSummary(); }}>Resumen</a>
      {[
        ['productos', 'Por producto · contraste anterior'], ['clientes', 'Por cliente'], ['meses', 'Mes a mes'],
        ['alertas', 'Alertas · cargar'], ['excel', 'Comparar con Excel'], ['imputaciones', 'Reglas de imputación'],
        ['draxton', 'Draxton (grupo)'], ['estado', 'Estado'],
      ].map(([view, label]) => <a key={view} href={`#${view}`} aria-current={legacyView === view ? 'page' : undefined} onClick={e => { e.preventDefault(); void open(view); }}>{label}</a>)}
      <a href={`/admin/rentabilidad/conciliacion?month=${period}`}>Conciliación por proveedor</a>
    </nav>}>
      <div className="summary-kpis"><Kpis items={[
        { label: 'Facturación', value: compactFormat(total.income), sub: `${monthLabel(period)} · incluye residual` },
        { label: 'Coste', value: compactFormat(total.cost), sub: 'Mes seleccionado' },
        { label: 'Margen', value: compactFormat(total.margin), sub: 'Antes de personal' },
        { label: 'Margen %', value: <span className={`summary-pct--${summaryPercentTone(total.marginPct)}`}>{compactFormat(total.marginPct, 'marginPct')}</span>, sub: 'Base de ingreso incluida en margen' },
        { label: 'Después de personal', value: compactFormat(total.afterPersonal), sub: 'Mes seleccionado' },
        { label: 'Después de personal %', value: <span className={`summary-pct--${summaryPercentTone(total.afterPersonalMarginPct)}`}>{compactFormat(total.afterPersonalMarginPct, 'afterPersonalMarginPct')}</span>, sub: 'Base de ingreso incluida en margen' },
        { label: 'Margen acumulado', value: compactFormat(initialSummary.ytd.total.margin), sub: `enero–${monthLabel(initialSummary.ytd.closedThrough ?? period)}` },
      ]} /></div>
    </TopBar>
    <main className="wrap"><section className="view" aria-label="Resumen de rentabilidad">
      <DerivedPublicationNotice publicationStatus={publicationStatus} readOnly={publicationReadOnly} />
      {busy && <Note>Preparando la vista solicitada… El resumen sigue disponible y puedes cambiar de pestaña sin esperar.</Note>}{error && <Note tone="bad">{error}</Note>}
      <div className="row" style={{ justifyContent: 'space-between' }}><h1>Rentabilidad · {monthLabel(period)}</h1><span className="pill mod">Provisional · incluye estimaciones</span></div>
      <FastSummaryTables summary={initialSummary} />
      <details className="fold"><summary>Detalles · publicación, documentos y fuentes</summary><div className="foldbody">
        <p className="small">Foto / Publicación v{initialSummary.snapshot.version} · preparada {initialSummary.preparedAt} · {publicationStatus ? `revisión servida ${publicationStatus.servedRevision}; revisión actual ${publicationStatus.currentRevision}` : 'revisión vigente del grafo comprobada al cargar'}. Sólo agregados; documentos, fuentes de servicios, alertas e historial se cargan bajo demanda con permisos actuales.</p>
        <button type="button" className="btn" onClick={() => void open('resumen')}>Documentos / fuentes de servicios / resumen anterior</button>
      </div></details>
    </section></main>
  </IoShell>;
}
