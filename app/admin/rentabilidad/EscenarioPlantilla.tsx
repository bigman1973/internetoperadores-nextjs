'use client';
import { useEffect, useRef, useState } from 'react';
import { eur } from '@/components/io-ui/kit';
import type { DraxtonPlazasDTO } from '@/lib/rentabilidad/draxton-plazas';

type Props = { month: string; income: number | null; contribution: number | null; personalCents: string | null; afterPersonalCents: string | null; personalState?: string; basis?: 'CONSOLIDATED' };
const knownCents = (value: string | null) => value !== null && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) / 100 : null;

export default function EscenarioPlantilla({ month, income, contribution, personalCents, afterPersonalCents, personalState, basis }: Props) {
  const [plan, setPlan] = useState<DraxtonPlazasDTO | null>(null), [full, setFull] = useState(false), [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0); const sequence = useRef(0);
  useEffect(() => { const refresh = () => setRevision(n => n + 1); window.addEventListener('draxton-plazas-updated', refresh); return () => window.removeEventListener('draxton-plazas-updated', refresh); }, []);
  useEffect(() => {
    const controller = new AbortController(), seq = ++sequence.current;
    setPlan(null); setNotice('');
    async function load() {
      try {
        const response = await fetch(`/api/admin/rentabilidad/plazas?month=${encodeURIComponent(month)}`, { cache: 'no-store', signal: controller.signal });
        if (controller.signal.aborted || seq !== sequence.current) return;
        if (!response.ok) { setNotice('Previsión de plazas no disponible; no se interpreta como coste cero.'); return; }
        const data = await response.json(); if (!controller.signal.aborted && seq === sequence.current) setPlan(data);
      } catch { if (!controller.signal.aborted && seq === sequence.current) setNotice('No se pudo consultar la previsión de plazas.'); }
    }
    void load(); return () => controller.abort();
  }, [month, revision]);
  const consolidated = basis === 'CONSOLIDATED';
  const pool = !consolidated && personalState === 'PENDIENTE' ? null : knownCents(personalCents);
  const after = knownCents(afterPersonalCents);
  const extra = plan?.rentabilidadForecast.extraCostCents == null ? null : plan.rentabilidadForecast.extraCostCents / 100;
  const selected = full ? after !== null && extra !== null ? after - extra : null : after;
  const pct = selected !== null && income !== null && income !== 0 ? 100 * selected / income : null;
  const state = personalState === 'ESTIMADO' || personalState === 'REAL' ? personalState : 'PENDIENTE';
  const selectedState = full ? selected === null ? 'PENDIENTE' : 'ESTIMADO' : state;
  return <div className="panel" aria-label="Escenario de Rentabilidad con personal">
    <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}><div><h2>Margen después de personal</h2><p className="help">{consolidated ? 'Usa el margen consolidado de IO telecom y otros + Draxton (grupo) y el resultado después de personal enviados por el informe. No vuelve a restar la bolsa.' : 'Conserva el margen de contribución de la foto actual; la bolsa y la plantilla prevista se muestran aparte.'}</p></div><div className="seg" role="group" aria-label="Escenario Rentabilidad"><button type="button" aria-pressed={!full} onClick={() => setFull(false)}>Margen actual</button><button type="button" aria-pressed={full} onClick={() => setFull(true)}>Margen con plantilla completa</button></div></div>
    {consolidated && <p className="small"><span className={`pill ${selectedState === 'REAL' ? 'ok' : 'mod'}`}>{selectedState}</span> {state === 'ESTIMADO' && 'Incluye costes estimados de la fuente del mes; no acredita nómina exacta ni cierre.'}</p>}
    <div className="kpis" style={{ marginTop: 12 }}><div className="kpi"><div className="eyebrow">{consolidated ? 'Consolidado · antes de personal' : 'Contribución · foto actual'}</div><div className="v">{consolidated && contribution === null ? 'pendiente' : eur(contribution)}</div></div><div className="kpi"><div className="eyebrow">Bolsa de personal a clientes</div><div className="v">{pool === null ? 'Pendiente' : eur(pool)}</div></div><div className="kpi"><div className="eyebrow">Después de personal{full ? ' y plazas' : ''}</div><div className="v">{selected === null ? 'Pendiente' : eur(selected)}</div></div><div className="kpi"><div className="eyebrow">Margen %</div><div className="v">{pct === null ? consolidated ? 'pendiente' : '—' : `${pct.toLocaleString('es-ES', { maximumFractionDigits: 1 })} %`}</div></div></div>
    <p className="small muted" style={{ marginTop: 10 }}>{full ? 'ESTIMADO: resta únicamente el coste previsto adicional de las plazas vigentes. No crea nóminas ni sustituye costes reales.' : consolidated ? 'Área 5 mensual por defecto: coste empresa exacto si existe; si falta, promedio disponible hasta el mes marcado ESTIMADO. Sin fuente calculable, permanece pendiente.' : 'La versión vigente del mes se aplica al recalcular. Si faltan costes del mes o la nueva foto, el resultado permanece pendiente.'} {full && `Coste adicional previsto: ${extra === null ? 'pendiente de fuente' : eur(extra)}.`}</p>
    <p className="small muted">Base 299/devengo, con las referencias desactivables que consten en el informe. Una asignación mensual declarada de cabeceras no acredita líneas fiscales ni el periodo de servicio ISP; el libro completo de ISP aún no está activado como fuente general. Este escenario no acredita cierre fiscal ni corrige la falta de documentos.</p>
    {notice && <p className="small muted">{notice}</p>}
  </div>;
}
