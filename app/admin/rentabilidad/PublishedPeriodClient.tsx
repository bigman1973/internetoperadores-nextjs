'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { IoShell, Kpis, Note, TopBar, monthLabel } from '@/components/io-ui/kit';
import type { FastSummary } from '@/lib/rentabilidad/fast-summary';
import { FastSummaryTables, SUMMARY_PLAIN_UI_STYLES } from './FastSummaryClient';
import PeriodModeSelector from './PeriodModeSelector';
import { summaryValue } from './summary-format';
import type { PublishedPeriodModel } from './published-period-model';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

const Details = dynamic(() => import('./PublishedPeriodDetails'), { loading: () => <p role="status">Cargando el detalle…</p> });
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
      if (!response.ok) throw Error('No se pudo cargar el detalle del año. Vuelve a intentarlo.');
      const data = await response.json();
      if (data.summary?.revision !== initialSummary.revision || data.summary?.projectionHash !== initialSummary.projectionHash || data.summary?.snapshot?.id !== initialSummary.snapshot.id || data.summary?.snapshot?.version !== initialSummary.snapshot.version || data.summary?.snapshot?.sourceHash !== initialSummary.snapshot.sourceHash || data.model?.year !== year || data.model?.through !== through) throw Error('Los datos han cambiado. Recarga la página para ver el detalle.');
      if (publicationStatus && (data.publicationStatus?.servedRevision !== publicationStatus.servedRevision || data.publicationStatus?.sourceHash !== publicationStatus.sourceHash)) throw Error('Los datos han cambiado. Recarga la página para ver el detalle.');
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
    <style>{SUMMARY_PLAIN_UI_STYLES}</style>
    <TopBar eyebrow="Rentabilidad" controls={<>
      <label>Mes <input type="month" aria-label="Volver a un mes publicado" defaultValue={through} min={`${year}-01`} max={`${year}-12`} onChange={event => { if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(event.target.value)) window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month: event.target.value, mode: 'real' })}${window.location.hash}`); }} /></label>
      <PeriodModeSelector month={through} annual />
      <span className="pill mod">Acumulado publicado · solo consulta</span>
    </>} tabs={<nav className="tabs" aria-label="Vistas del año">{views.map(key => <a href={`#${key}`} key={key} aria-current={view === key ? 'page' : undefined} onClick={event => { event.preventDefault(); go(key); }}>{labels[key]}</a>)}<a href={`/admin/rentabilidad/conciliacion?year=${year}`}>Conciliación por proveedor</a></nav>}>
      <p className="wrap summary-plain-intro">Consulta los ingresos, costes y resultados del año. Abre una fila para ver su detalle o elige un mes.</p>
      <div className="summary-plain-kpis"><Kpis items={[
        { label: 'Facturación', value: summaryValue(total.income), sub: `enero–${monthLabel(through)} · incluye sin clasificar` },
        { label: 'Coste', value: summaryValue(total.cost), sub: 'Suma de los meses cerrados publicados' },
        { label: 'Margen', value: summaryValue(total.margin), sub: 'Antes de personal · acumulado' },
        { label: 'Después de personal', value: summaryValue(total.afterPersonal), sub: 'Suma exacta de los meses publicados' },
      ]} /></div>
    </TopBar>
    <main className="wrap"><section className="view" aria-label="Rentabilidad acumulada del año">
      <div className="row" style={{ justifyContent: 'space-between' }}><h1>Rentabilidad · Año {year} (acumulado)</h1><span className="pill mod">Provisional · incluye estimaciones</span></div>
      <DerivedPublicationNotice publicationStatus={livePublicationStatus} readOnly={publicationReadOnly} />
      <Note><strong>Enero–{monthLabel(through)} · {Number(through.slice(5))} meses.</strong> {excluded.length > 0 && <>{excluded.map(month => monthLabel(month)).join(', ')}: mes abierto, fuera del acumulado. </>}Se suman los meses publicados sin cambiar sus cifras. No es cierre fiscal; incluye costes pendientes y estimados.</Note>
      <p className="small muted">Sin comparativa con el año anterior: no hay datos publicados de {Number(year) - 1} en esta vista. Reglas, acciones y exportación mensual siguen disponibles en el modo mes.</p>
      {busy && <p role="status">Cargando el detalle. El resumen sigue disponible.</p>}
      {error && <Note tone="bad"><span role="alert">{error.startsWith('Los datos han cambiado.') ? 'Los datos han cambiado. Recarga la página para ver el detalle.' : 'No se pudo cargar el detalle del año.'}</span> <button type="button" className="btn" disabled={busy} onClick={() => void load()}>Volver a intentar</button></Note>}
      {view === 'resumen' ? <>
        <FastSummaryTables summary={initialSummary} annualOnly />
        <details className="fold" onToggle={event => { if (event.currentTarget.open) void load(); }}><summary>Ver resultados de cada mes</summary><div className="foldbody">
          {model ? <div className="tablewrap"><table aria-label="Meses incluidos en el acumulado"><thead><tr><th>Mes publicado</th><th className="n">IO después de personal</th><th className="n">Total antes de personal</th><th className="n">Total después de personal</th></tr></thead><tbody>{model.monthly.map(row => <tr key={row.month}><th scope="row"><a href={`/admin/rentabilidad?month=${row.month}&mode=real`}>{monthLabel(row.month)}</a></th><td className="n">{summaryValue(row.blocks.find(block => block.id === 'IO_TELECOM')?.afterPersonal, '', 2)}</td><td className="n">{summaryValue(row.total.margin, '', 2)}</td><td className="n">{summaryValue(row.total.afterPersonal, '', 2)}</td></tr>)}</tbody></table></div> : <p className="small">Abre este detalle para consultar los meses incluidos. Las cifras del resumen no cambian.</p>}
        </div></details>
      </> : model ? <Details model={model} view={view} /> : !busy && !error ? <button type="button" className="btn" onClick={() => void load()}>Abrir detalle del año</button> : null}
      <details className="fold"><summary>Sobre los datos del año</summary><div className="foldbody"><p className="small">El detalle corresponde a los mismos meses que el resumen. Los importes por producto ya están incluidos y no se suman otra vez.</p></div></details>
    </section></main>
  </IoShell>;
}
