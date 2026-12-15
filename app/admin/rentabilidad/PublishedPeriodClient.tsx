'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { IoShell, Kpis, Note, TopBar, monthLabel } from '@/components/io-ui/kit';
import type { FastSummary } from '@/lib/rentabilidad/fast-summary';
import { FastSummaryTables } from './FastSummaryClient';
import PeriodModeSelector from './PeriodModeSelector';
import { summaryValue, summaryPercentTone } from './summary-format';
import type { PublishedPeriodModel } from './published-period-model';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

const Details = dynamic(() => import('./PublishedPeriodDetails'), { loading: () => <p role="status">Abriendo el detalle publicado…</p> });
const views = ['resumen', 'productos', 'clientes', 'draxton'] as const;
type View = typeof views[number];
const labels: Record<View, string> = { resumen: 'Resumen', productos: 'Por producto', clientes: 'Por cliente', draxton: 'Draxton (grupo)' };
const validView = (value: string): value is View => views.includes(value as View);

/** Únicamente consulta de agregados publicados. El modo año no expone editores ni recálculo. */
export default function PublishedPeriodClient({ initialSummary, initialModel, initialView = 'resumen', publicationStatus, publicationReadOnly = false }: {
  initialSummary: FastSummary; initialModel?: PublishedPeriodModel; initialView?: View; publicationStatus?: DerivedPublicationStatus; publicationReadOnly?: boolean;
}) {
  const [view, setView] = useState<View>(initialView);
  const [model, setModel] = useState<PublishedPeriodModel | null>(initialModel ?? null);
  const [livePublicationStatus, setLivePublicationStatus] = useState(publicationStatus);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const loaded = useRef<PublishedPeriodModel | null>(initialModel ?? null);
  const pending = useRef(false), controller = useRef<AbortController | null>(null);
  const year = initialSummary.period.slice(0, 4), through = initialSummary.ytd.closedThrough!;
  const total = initialSummary.ytd.total;
  const excluded = initialSummary.ytd.excludedOpenMonths ?? [];
  async function load() {
    if (loaded.current || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    const request = new AbortController(); controller.current = request;
    try {
      const response = await fetch(`/api/admin/rentabilidad?${new URLSearchParams({ view: 'published-period', period: year })}`, { cache: 'no-store', credentials: 'same-origin', signal: request.signal });
      if (!response.ok) throw Error('No se pudo cargar el acumulado publicado. Comprueba el acceso o vuelve a intentarlo; no se ha recalculado ningún mes.');
      const data = await response.json();
      if (data.summary?.revision !== initialSummary.revision || data.summary?.projectionHash !== initialSummary.projectionHash || data.summary?.snapshot?.id !== initialSummary.snapshot.id || data.summary?.snapshot?.version !== initialSummary.snapshot.version || data.summary?.snapshot?.sourceHash !== initialSummary.snapshot.sourceHash || data.model?.year !== year || data.model?.through !== through) throw Error('La publicación ha cambiado. Recarga la página para ver una única foto coherente; no se mezclan revisiones.');
      if (publicationStatus && (data.publicationStatus?.servedRevision !== publicationStatus.servedRevision || data.publicationStatus?.sourceHash !== publicationStatus.sourceHash)) throw Error('La publicación ha cambiado. Recarga la página para ver una única foto coherente; no se mezclan paquetes.');
      loaded.current = data.model;
      setModel(data.model);
      setLivePublicationStatus(data.publicationStatus ?? publicationStatus);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'Acumulado publicado no disponible.');
    } finally {
      pending.current = false;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  function go(next: View) {
    setView(next);
    window.history.replaceState(null, '', `/admin/rentabilidad?${new URLSearchParams({ period: year })}#${next}`);
    if (next !== 'resumen') void load();
  }
  useEffect(() => {
    const read = () => { const next = window.location.hash.slice(1); if (validView(next)) { setView(next); if (next !== 'resumen') void load(); } };
    read(); window.addEventListener('hashchange', read);
    return () => { window.removeEventListener('hashchange', read); controller.current?.abort(); };
  }, []);
  return <IoShell>
    <TopBar eyebrow="Rentabilidad · cinco bloques de negocio" controls={<>
      <label>Mes <input type="month" aria-label="Volver a un mes publicado" defaultValue={through} min={`${year}-01`} max={`${year}-12`} onChange={event => { if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value)) window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month: event.target.value, mode: 'real' })}${window.location.hash}`); }} /></label>
      <PeriodModeSelector month={through} annual />
      <span className="pill mod">Acumulado publicado · solo consulta</span>
    </>} tabs={<nav className="tabs" aria-label="Vistas del año">{views.map(key => <a href={`#${key}`} key={key} aria-current={view === key ? 'page' : undefined} onClick={event => { event.preventDefault(); go(key); }}>{labels[key]}</a>)}<a href={`/admin/rentabilidad/conciliacion?year=${year}`}>Conciliación por proveedor</a></nav>}>
      <div className="summary-kpis"><Kpis items={[
        { label: 'Facturación', value: summaryValue(total.income), sub: `enero–${monthLabel(through)} · incluye residual` },
        { label: 'Coste', value: summaryValue(total.cost), sub: 'Suma de los meses cerrados publicados' },
        { label: 'Margen', value: summaryValue(total.margin), sub: 'Antes de personal · acumulado' },
        { label: 'Margen %', value: <span className={`summary-pct--${summaryPercentTone(total.marginPct)}`}>{summaryValue(total.marginPct, 'marginPct')}</span>, sub: 'Base de ingreso incluida en margen' },
        { label: 'Después de personal', value: summaryValue(total.afterPersonal), sub: 'Suma exacta de los meses publicados' },
        { label: 'Después de personal %', value: <span className={`summary-pct--${summaryPercentTone(total.afterPersonalMarginPct)}`}>{summaryValue(total.afterPersonalMarginPct, 'afterPersonalMarginPct')}</span>, sub: 'Base de ingreso incluida en margen' },
        { label: 'Período acumulado', value: `${Number(through.slice(5))} meses`, sub: `enero–${monthLabel(through)}` },
      ]} /></div>
    </TopBar>
    <main className="wrap"><section className="view" aria-label="Rentabilidad acumulada del año">
      <div className="row" style={{ justifyContent: 'space-between' }}><h1>Rentabilidad · Año {year} (acumulado)</h1><span className="pill mod">Provisional · incluye estimaciones</span></div>
      <DerivedPublicationNotice publicationStatus={livePublicationStatus} readOnly={publicationReadOnly} />
      <Note><strong>Enero–{monthLabel(through)}.</strong> {excluded.length > 0 && <>{excluded.map(month => monthLabel(month)).join(', ')}: mes ABIERTO, fuera del acumulado. </>}Suma de meses ya publicados, sin recalcular el motor. No es cierre fiscal; se mantienen costes pendientes y estimados.</Note>
      <p className="small muted">Sin comparativa con el año anterior: no hay datos publicados de {Number(year) - 1} en esta vista. Reglas, acciones y exportación mensual siguen disponibles en el modo mes.</p>
      {busy && <p role="status">Agregando el detalle de los meses cerrados publicados…</p>}
      {error && <Note tone="bad"><span role="alert">{error}</span> <button type="button" className="btn" disabled={busy} onClick={() => void load()}>Reintentar lectura</button></Note>}
      {view === 'resumen' ? <>
        <FastSummaryTables summary={initialSummary} annualOnly />
        <details className="fold" onToggle={event => { if (event.currentTarget.open) void load(); }}><summary>Ver detalle · suma de meses e IO después de personal</summary><div className="foldbody">
          {model ? <div className="tablewrap"><table aria-label="Meses incluidos en el acumulado"><thead><tr><th>Mes publicado</th><th className="n">IO después de personal</th><th className="n">Consolidado antes</th><th className="n">Consolidado después</th></tr></thead><tbody>{model.monthly.map(row => <tr key={row.month}><th scope="row"><a href={`/admin/rentabilidad?month=${row.month}&mode=real`}>{monthLabel(row.month)}</a></th><td className="n">{summaryValue(row.blocks.find(block => block.id === 'IO_TELECOM')?.afterPersonal, '', 2)}</td><td className="n">{summaryValue(row.total.margin, '', 2)}</td><td className="n">{summaryValue(row.total.afterPersonal, '', 2)}</td></tr>)}</tbody></table></div> : <p className="small">El desglose se lee bajo demanda de la misma publicación; no modifica las tarjetas.</p>}
        </div></details>
      </> : model ? <Details model={model} view={view} /> : !busy && !error ? <button type="button" className="btn" onClick={() => void load()}>Cargar detalle anual publicado</button> : null}
      <details className="fold"><summary>Publicación y límites</summary><div className="foldbody"><p className="small">Foto v{initialSummary.snapshot.version} · preparada {initialSummary.preparedAt}. {livePublicationStatus ? `Revisión servida ${livePublicationStatus.servedRevision}; revisión actual ${livePublicationStatus.currentRevision}` : 'Revisión vigente comprobada al cargar'}; el detalle exige los meses cerrados completos y una sola revisión. Una caché ausente o inconsistente no se reconstruye en esta consulta. Los detalles por producto son el contraste analítico publicado y no una fuente adicional a los cinco bloques.</p></div></details>
    </section></main>
  </IoShell>;
}
