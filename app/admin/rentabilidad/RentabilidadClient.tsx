'use client';
import { useEffect, useMemo, useRef, useState, Fragment } from 'react';
import dynamic from 'next/dynamic';
import { FilterTable, IoShell, Note, Toast, TopBar, eur, monthLabel, MESES, MESES_LARGO } from '@/components/io-ui/kit';
import { AlertAction, ExternalCostsEditor, RulesEditor, type Mutate } from './Editors';
import { Comparison, SystemState } from './Legacy';
import Desglose, { type DesgloseSel } from './Desglose';
import { Chip, Heat, Rank, Spark, Trend, mg, type HeatRow, type MV, type RankRow } from './charts';
import { TIPO_NOMBRE, clientTipo, compareRows, groupAlerts, monthProducts, monthsOf, pr18DetailsEnabled, pr18DraxtonTelecomSubgroups, productMonthMargin, rowTotals, totalsOf, zoomCustomerInvoicesForMonth, type AlertGroup } from './io-model';
import { array, financialColumns, numeric, type Mode, type Report, type Row } from './view-model';

import ReglasImputacion from './ReglasImputacion';
import DraxtonGrupo from './DraxtonGrupo';
import EscenarioPlantilla from './EscenarioPlantilla';
import BloquesNegocio, { businessMetricStatus, businessMetricText, businessSummaryMetricText, exportBusinessBlocks, selectedBusinessPeriod, type BusinessBlocksReport } from './BloquesNegocio';
import UnmatchedSalesCosts from './UnmatchedSalesCosts';
import { committeeState, committeeStateLabel, committeeBasisLabel, committeeGap, technicalBasis, technicalGaps, DRAXTON_SCOPE_TEXT, draxtonBillingNotice, type CommitteeMetric } from './committee-presentation';
import ProductCostAttribution, { DraxtonGroupCostNote } from './ProductCostAttribution';
import { clientCostInDraxtonGroup, contractCostInDraxtonGroup, hasProportionalCost, productCostAttribution, PROPORTIONAL_COST_LABEL } from './product-cost-attribution';
import { summaryPercentTone } from './summary-format';
import PeriodModeSelector from './PeriodModeSelector';
import StructureGroupPanel from './StructureGroupPanel';
import AnnualServicesPanel from './AnnualServicesPanel';
import { BilledIncomeCoverageNote } from './BilledIncomeNote';
import { reconciliationDisplayClients, ReconciliationGroupMembers, ReconciliationSourceNote } from './ReconciliationDetails';
import RedProviderTable from './RedProviderTable';
import { categoryOptions, clientPresentation, contractMbps, contractPresentation, costProvider, costSources, matchesProduct, productClients, selectionPresentation, sourceTotal, sumKnownAmounts, sumNullable, unallocatedSources, visibleContracts } from './contract-selection';
import { clientMoney, contractMoney, ContractCost, ContractIdentity, ContractIncomeNote, ContractInfo, ContractPercent, ContractRedCostNote, ContractSortHeader, ContractSourceList, ContractTable, displayedContractCost, PartialMarginNote, ProvisionalCost, sortedContracts, sortContractRows } from './ContractTable';
import DerivedPublicationNotice from './DerivedPublicationNotice';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';
import MarginAlertsPanel from './MarginAlertsPanel';

// The public static telecom evidence is split away from the initial client shell
// and loaded only for the version-gated PR18 product detail view.
const Pr18Details = dynamic(() => import('./Pr18Details'), { loading: () => <p className="small" role="status">Cargando detalle por factura PR18…</p> });

const VIEWS = ['resumen', 'productos', 'clientes', 'meses', 'alertas', 'excel'] as const;
const LABELS: Record<(typeof VIEWS)[number], string> = { resumen: 'Resumen', productos: 'Por producto', clientes: 'Por cliente', meses: 'Mes a mes', alertas: 'Alertas', excel: 'Comparar con Excel' };
type View = (typeof VIEWS)[number] | 'reglas' | 'estado' | 'imputaciones' | 'draxton';
const shiftMonth = (ym: string, d: number) => { const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + d; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mlong = (ym: string) => `${cap(MESES_LARGO[Number(ym.slice(5, 7)) - 1])} ${ym.slice(0, 4)}`;
const pctF = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? '—' : (v < 0 ? '−' : '') + Math.abs(v * 100).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' %');
const f100 = (v: number | null | undefined) => (v == null ? null : v / 100);
const Dot = () => <span className="dot" title="Incluye coste estimado" />;
type Abrir = (s: DesgloseSel) => void;
const Lnk = ({ onClick, title, children }: { onClick: () => void; title: string; children: React.ReactNode }) => <button type="button" className="lnk" title={title} onClick={e => { e.stopPropagation(); onClick(); }}>{children}</button>;
type Preset = { prod?: string; flag?: string; n: number };

/** Contrato económico agregado del informe guardado. No reconstruye cifras ni costes individuales. */
const committeeOf = (report: Report, mode: Mode): CommitteeMetric | null => mode === 'real' && report.summary?.consolidated && typeof report.summary.consolidated === 'object' ? report.summary.consolidated : null;
const known = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const committeeMoney = (value: unknown) => known(value) === null ? 'pendiente' : eur(known(value), 2);
const committeePct = (value: unknown) => known(value) === null ? 'pendiente' : pctF(f100(known(value)));
function committeeValue(metric: CommitteeMetric | null | undefined, field: keyof CommitteeMetric, fallback: keyof CommitteeMetric, pct = false) {
  if (metric?.billingPending === true && /margin|afterPersonal/i.test(field)) return 'pendiente · mes abierto';
  const full = known(metric?.[field]), partial = known(metric?.[fallback]), format = pct ? committeePct : committeeMoney;
  return full !== null ? format(full) : partial !== null ? <>{format(partial)}<div className="small muted">incompleto</div></> : 'pendiente';
}

/** Redondeo decimal a céntimos, sin truncar ni convertir ausencias en cero. */
export function reportEurosToCents(value: unknown): string | null {
  const n = known(value); if (n === null) return null;
  const [mantissa, exponent = '0'] = Math.abs(n).toString().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = BigInt(whole + fraction), scale = fraction.length - Number(exponent);
  const divisor = scale > 2 ? BigInt(10) ** BigInt(scale - 2) : BigInt(1);
  const rounded = scale > 2 ? (digits + divisor / BigInt(2)) / divisor : digits * BigInt(10) ** BigInt(2 - scale);
  const signed = n < 0 ? -rounded : rounded;
  return Number.isSafeInteger(Number(signed)) ? signed.toString() : null;
}

export default function RentabilidadClient({ initialReport, initialView = 'resumen', publicationReadOnly = false }: { initialReport: Report; initialView?: View; publicationReadOnly?: boolean }) {
  const [report, setReport] = useState(initialReport); const [view, setView] = useState<View>(initialView);
  const [busy, setBusy] = useState(''); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [focusType, setFocusType] = useState<string | null>(null); const [openProd, setOpenProd] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>({ n: 0 }); const [acc, setAcc] = useState('');
  const [desg, setDesg] = useState<DesgloseSel | null>(null);
  const operation = useRef(false);
  const mode: Mode = report.mode === 'contratado' ? 'contratado' : 'real';
  const readOnly = initialReport.readOnly === true || report.readOnly === true;
  const readOnlyMessage = 'Modo solo lectura en producción. Puedes consultar, exportar y ver el desglose. No se guardan cambios ni se recalcula o sincroniza.';
  const period = report.period; const months = useMemo(() => monthsOf(period), [period]); const mi = Number(period.slice(5, 7)) - 1;
  // Cinco bloques sólo en Facturado. Contratado conserva íntegro el contrato main.
  const businessBlocks: BusinessBlocksReport | null = mode === 'real' && report.businessBlocks && typeof report.businessBlocks === 'object' && !Array.isArray(report.businessBlocks) ? report.businessBlocks : null;
  const blocksSelected = businessBlocks ? selectedBusinessPeriod(businessBlocks, period) : null;
  const blocksTotal = blocksSelected?.total;
  useEffect(() => { if (!message) return; const t = setTimeout(() => setMessage(''), 7000); return () => clearTimeout(t); }, [message]);
  /* Enlaces #resumen, #alertas… como en la maqueta */
  useEffect(() => { const read = () => { const h = window.location.hash.slice(1); if ([...VIEWS,'imputaciones','draxton'].includes(h as any)) setView(h as View); }; read(); window.addEventListener('hashchange', read); return () => window.removeEventListener('hashchange', read); }, []);
  const go = (v: View) => { setView(v); try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${[...VIEWS,'imputaciones','draxton'].includes(v as any) ? `#${v}` : ''}`); } catch { /* sin historial */ } };

  /* ── Lógica de datos: la misma de antes (mismas APIs, mismas confirmaciones) ── */
  async function request(path: string, body?: Row) {
    if (body && readOnly) throw new Error(readOnlyMessage);
    const res = await fetch(`/api/admin/rentabilidad${path}`, { method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    let json: Row; try { json = await res.json(); } catch { throw new Error('El servidor no ha devuelto un resultado claro. Mira «Estado» antes de repetir la operación.'); }
    if (!res.ok) { if (json.run?.id) setReport(current => ({ ...current, runs: [...array(current.runs).filter(run => run.id !== json.run.id), json.run] })); throw new Error(typeof json.error === 'string' ? json.error : 'No se ha podido completar la operación.'); }
    return json;
  }
  function begin(label: string) { if (operation.current) return false; operation.current = true; setBusy(label); setError(''); setMessage(''); return true; }
  function end() { operation.current = false; setBusy(''); }
  function apply(data: Row) { setReport(current => ({ ...(data as Report), readOnly: initialReport.readOnly === true || current.readOnly === true || data.readOnly === true })); window.history.replaceState(null, '', `/admin/rentabilidad?${new URLSearchParams({ month: data.period, mode: data.mode })}${window.location.hash}`); }
  async function load(nextMonth: string, nextMode: Mode) {
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(nextMonth)) { setError('Elige un mes válido.'); return; }
    if (!begin(`Cargando ${mlong(nextMonth)}…`)) return;
    try { apply(await request(`?${new URLSearchParams({ month: nextMonth, mode: nextMode })}`)); } catch (failure) { setError((failure as Error).message); } finally { end(); }
  }
  async function recalculate(kind: 'PROYECCION' | 'CIERRE' = 'PROYECCION') {
    if (readOnly) { setError(readOnlyMessage); return; }
    if (kind === 'CIERRE' && !window.confirm(`¿Guardar el cierre de ${mlong(period)}? Lo que aún no tenga factura seguirá marcado como pendiente. No modifica la contabilidad.`)) return;
    if (!begin(kind === 'CIERRE' ? 'Guardando el cierre…' : 'Recalculando…')) return;
    try { apply(await request('/recalculate', { month: period, mode, kind })); setMessage(kind === 'CIERRE' ? 'Cierre guardado. Lo pendiente sigue marcado como provisional.' : 'Recálculo terminado. Los datos están al día.'); }
    catch (failure) { setError((failure as Error).message); } finally { end(); }
  }
  const mutate: Mutate = async (path, body, success) => {
    if (readOnly) { setError(readOnlyMessage); return false; }
    if (!begin('Guardando y recalculando…')) return false; let saved = false;
    try {
      await request(`/${path}`, body); saved = true;
      try { apply(await request('/recalculate', { month: period, mode })); setMessage(success); }
      catch { setMessage(success); setError('Se ha guardado, pero no se ha podido recalcular. Usa «Recalcular el mes» en Acciones; no repitas el guardado.'); }
      return true;
    } catch (failure) { setError((failure as Error).message); return saved; } finally { end(); }
  };
  async function sync() {
    if (readOnly) { setError(readOnlyMessage); return; }
    if (!begin('Comprobando las sincronizaciones…')) return;
    try { await request('/sync', { month: period }); apply(await request(`?${new URLSearchParams({ month: period, mode })}`)); setMessage('Comprobación terminada. El resultado está en «Estado de las sincronizaciones».'); }
    catch (failure) { setError((failure as Error).message); } finally { end(); }
  }
  async function exportXlsx() {
    if (!begin('Preparando el Excel…')) return;
    try {
      if (businessBlocks && view === 'resumen') await exportBusinessBlocks(businessBlocks, period);
      else { const { exportTable } = await import('./export-table'); await exportTable(`Rentabilidad por producto ${period}`, [{ key: 'product', label: 'Producto' }, ...financialColumns(mode)], array(report.products), period); }
      setMessage('Excel descargado.');
    }
    catch { setError('No se pudo generar el Excel. Vuelve a intentarlo.'); } finally { end(); }
  }
  function action(v: string) {
    setAcc('');
    if (v === 'recalc') void recalculate(); else if (v === 'cierre') void recalculate('CIERRE'); else if (v === 'excel') void exportXlsx();
    else if (v === 'sync') void sync(); else if (v === 'reglas') go('reglas'); else if (v === 'estado') go('estado'); else if (v === 'imputaciones') go('imputaciones');
  }

  /* ── Datos derivados ── */
  const groups = useMemo(() => groupAlerts(report.alerts), [report.alerts]);
  const pend = array(report.alerts).filter(a => a.type === 'FACTURA_PROVEEDOR_PENDIENTE');
  const pendProviders = new Set(pend.map(a => String(a.provider ?? a.title))).size;
  const cur = useMemo(() => rowTotals(report.summary?.month ?? {}, mode), [report, mode]);
  const ytd = useMemo(() => rowTotals(report.summary?.ytd ?? {}, mode), [report, mode]);
  const prev = useMemo(() => { const p = monthProducts(report, shiftMonth(period, -1)); return p.length ? totalsOf(p, mode) : null; }, [report, period, mode]);
  const mp = f100(cur.marginPct), pp = f100(prev?.marginPct);
  const est = mode === 'real' && cur.estimated; const q = cur.quality;
  const pill = mode === 'contratado' ? { c: 'pill', t: 'Según contrato' } : est || pend.length ? { c: 'pill mod status', t: `Provisional · faltan facturas de ${pendProviders || 1} proveedor${pendProviders > 1 ? 'es' : ''}` } : { c: 'pill ok status', t: 'Cerrado' };
  const showAlerts = (type?: string) => { setFocusType(type ?? null); go('alertas'); };
  const showClients = (p: { prod?: string; flag?: string }) => { setPreset({ ...p, n: preset.n + 1 }); go('clientes'); };

  const committee = committeeOf(report, mode), state = committeeState(committee);
  const committeePrev: CommitteeMetric | null = committee ? report.consolidated?.byMonth?.[shiftMonth(period, -1)] ?? null : null;
  const cm = known(committee?.marginPct), pm = known(committeePrev?.marginPct);
  const billingPending = committee?.billingPending === true;
  const headerPill = businessBlocks ? { c: businessMetricStatus(blocksTotal) === 'Real · fuentes del informe' ? 'pill ok status' : 'pill mod status', t: businessMetricStatus(blocksTotal) } : committee ? { c: state === 'REAL' && !billingPending ? 'pill ok status' : 'pill mod status', t: committeeStateLabel(committee) } : pill;
  const incomplete = committee !== null && known(committee.cost) === null;

  return <IoShell>
    <TopBar eyebrow={businessBlocks ? 'Rentabilidad · cinco bloques de negocio' : committee ? billingPending ? 'Rentabilidad · consolidado · mes abierto' : 'Rentabilidad · consolidado antes de personal' : 'Rentabilidad · margen de contribución'}
      controls={<>
        <div className="mnav" aria-label="Mes"><button type="button" aria-label="Mes anterior" disabled={!!busy || period <= '2026-01'} onClick={() => void load(shiftMonth(period, -1), mode)}>◂</button><strong>{mlong(period)}</strong><button type="button" aria-label="Mes siguiente" disabled={!!busy || period >= '2026-12'} onClick={() => void load(shiftMonth(period, 1), mode)}>▸</button></div>
        <PeriodModeSelector month={period} />
        <div className="seg" role="group" aria-label="Vista">
          <button type="button" aria-pressed={mode === 'real'} disabled={!!busy} onClick={() => mode !== 'real' && void load(period, 'real')} title="Lo que realmente se ha facturado y pagado">Facturado</button>
          <button type="button" aria-pressed={mode === 'contratado'} disabled={!!busy} onClick={() => mode !== 'contratado' && void load(period, 'contratado')} title="Lo que dicen los contratos firmados">Contratado</button></div>
        <button type="button" className={headerPill.c} onClick={() => showAlerts(pend.length ? 'FACTURA_PROVEEDOR_PENDIENTE' : undefined)}>{headerPill.t}</button>
        <select className="f" aria-label="Acciones" value={acc} disabled={!!busy} onChange={e => action(e.target.value)}>
          <option value="">Acciones</option><option value="imputaciones">Reglas de imputación</option>{!readOnly && <><option value="recalc">Recalcular el mes</option><option value="cierre">Guardar cierre del mes</option><option value="sync">Comprobar sincronizaciones</option></>}<option value="excel">Exportar a Excel</option><option value="reglas">Reglas y costes de proveedor</option><option value="estado">Estado de las sincronizaciones</option></select>
      </>}
      tabs={<nav className="tabs" aria-label="Vistas">{VIEWS.map(v => <a key={v} href={`#${v}`} data-v={v} aria-current={view === v ? 'page' : undefined} onClick={e => { e.preventDefault(); go(v); }}>{LABELS[v]}{v === 'alertas' && <> <span className="tag">{groups.length}</span></>}</a>)}<a href="#imputaciones" aria-current={view === 'imputaciones'?'page':undefined} onClick={e=>{e.preventDefault();go('imputaciones');}}>Reglas de imputación</a><a href="#draxton" aria-current={view === 'draxton'?'page':undefined} onClick={e=>{e.preventDefault();go('draxton');}}>Draxton (grupo)</a></nav>}>
      <div className={businessBlocks ? 'kpis summary-kpis' : 'kpis'}>
        {(businessBlocks ? [
          ['Ingreso · cinco bloques', businessSummaryMetricText(blocksTotal, 'income'), 'total del mes seleccionado · incluye residual'],
          ['Coste · cinco bloques', businessSummaryMetricText(blocksTotal, 'cost'), 'conocido y estimado · desglose en Ver detalle'],
          ['Margen antes de personal', businessSummaryMetricText(blocksTotal, 'margin'), businessMetricStatus(blocksTotal)],
          ['Margen % · cinco bloques', <span className={`summary-pct--${summaryPercentTone(blocksTotal?.marginPct)}`}>{businessSummaryMetricText(blocksTotal, 'marginPct')}</span>, 'base de ingreso incluida en margen'],
          ['Después de personal', businessSummaryMetricText(blocksTotal, 'afterPersonal'), 'personal agregado · desglose en Ver detalle'],
          ['Después de personal %', <span className={`summary-pct--${summaryPercentTone(blocksTotal?.afterPersonalMarginPct)}`}>{businessSummaryMetricText(blocksTotal, 'afterPersonalMarginPct')}</span>, 'base de ingreso incluida en margen'],
          ['Margen acumulado · cinco bloques', businessSummaryMetricText(businessBlocks.ytd?.total, 'margin'), `enero–${mlong(businessBlocks.ytd?.closedThrough ?? period)} · ${businessMetricStatus(businessBlocks.ytd?.total)}`],
        ] : committee ? [
          ['Ingreso consolidado', committeeMoney(committee.income), billingPending ? 'Carga parcial · falta facturación de Draxton' : 'fuente actual 299/devengo · no libro completo'],
          [incomplete || billingPending ? 'Coste conocido consolidado' : 'Coste consolidado', <>{billingPending ? committeeMoney(committee.knownCost ?? committee.cost) : committeeValue(committee, 'cost', 'knownCost')}{state === 'ESTIMADO' && <Dot />}</>, billingPending ? 'Carga parcial · costes conocidos, no cierre' : 'Draxton (grupo) incluido · bolsa aparte'],
          ['Margen antes de personal', committeeValue(committee, 'margin', 'provisionalMargin'), billingPending ? 'Sin margen hasta completar la facturación' : incomplete ? 'Sobre costes conocidos · incompleto, no REAL' : committeePrev && !committeePrev.billingPending ? `mes anterior ${committeeMoney(committeePrev.margin)} · ${committeeStateLabel(committeePrev)}` : 'mes anterior pendiente'],
          ['Margen % consolidado', committeeValue(committee, 'marginPct', 'provisionalMarginPct', true), billingPending ? 'Mes abierto · no comparable' : incomplete ? 'Sobre costes conocidos · faltan costes' : `antes de personal · vs mes anterior${cm !== null && pm !== null && !committeePrev?.billingPending ? ` · ${cm >= pm ? '▲' : '▼'} ${Math.abs(cm - pm).toLocaleString('es-ES', { maximumFractionDigits: 1 })} pts` : ' pendiente'}`],
          ['Margen acumulado consolidado', billingPending ? 'pendiente · mes abierto' : committeeValue(report.summary?.consolidatedYtd, 'margin', 'provisionalMargin'), `enero–${MESES_LARGO[mi]} · antes de personal`],
          ['Estado del consolidado', committeeStateLabel(committee), billingPending ? 'Ingreso cargado y costes conocidos · carga parcial' : state === 'ESTIMADO' ? 'Incluye costes estimados; no acredita cierre' : state === 'PENDIENTE' ? 'Faltan datos; no se interpretan como cero' : 'No acredita el libro completo de ISP'],
        ] : [
          ['Ingreso', eur(cur.income), mode === 'real' ? 'facturado en el mes' : 'cuota contratada'],
          ['Coste', <>{eur(cur.cost)}{est && <Dot />}</>, est ? `${eur(cur.costEst)} estimado` : mode === 'real' ? 'todo con factura' : 'coste de proveedor firmado'],
          ['Margen', eur(cur.margin), prev ? `mes anterior ${eur(prev.margin)}` : ''],
          ['Margen %', pctF(mp), `frente al mes anterior${mp != null && pp != null ? ` · ${mp >= pp ? '▲' : '▼'} ${Math.abs((mp - pp) * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} pts` : ''}`],
          ['Margen acumulado', eur(ytd.margin), `enero–${MESES_LARGO[mi]}`],
          ['Fiabilidad del dato', mode === 'real' && q != null ? pctF(q / 100, 0) : '—', mode === 'real' && q != null ? <div className="meter"><i style={{ width: `${Math.round(q)}%`, background: q < 80 ? 'var(--warn)' : 'var(--good)' }} /></div> : 'cuota de contratos'],
        ] as [string, React.ReactNode, React.ReactNode][]).map(([l, v, s]) => <div className="kpi" key={l}><div className="eyebrow">{l}</div><div className="v">{v}</div><div className="s">{s}</div></div>)}
      </div>
    </TopBar>
    <main className="wrap">
      <p className="small"><a href={`/admin/rentabilidad/conciliacion?month=${period}`}>Conciliación por proveedor · asignar líneas y consultar el historial</a></p>
      <DerivedPublicationNotice publicationStatus={report.publicationStatus as DerivedPublicationStatus | undefined} readOnly={publicationReadOnly} />
      {readOnly && <Note>{readOnlyMessage}</Note>}
      {!report.summary && <Note>{readOnly ? 'Aún no hay una proyección preparada para este mes. En producción no se recalcula.' : 'Aún no hay una proyección preparada para este mes.'}</Note>}
      {busy && <Note>{busy}</Note>}
      {error && <Note tone="bad"><b>No se ha podido completar.</b> {error}</Note>}
      {view === 'imputaciones' && <ReglasImputacion key={period} month={period} readOnly={readOnly} />}
      {view === 'draxton' && <DraxtonGrupo key={period} month={period} consolidated={committee} groupMetric={committee ? report.summary?.draxtonGroup ?? null : null} projects={mode === 'real' ? report.draxtonProjects ?? null : null} billingSource={mode === 'real' ? report.draxtonBillingSource ?? null : null} />}
      {view === 'resumen' && businessBlocks && <BloquesNegocio key={period} report={businessBlocks} period={period} />}
      {view === 'resumen' && !businessBlocks && committee && <CommitteeResumen report={report} metric={committee} />}
      {view === 'resumen' && !businessBlocks && committee && mode === 'real' && <EscenarioPlantilla key={`${period}-consolidated`} month={period} income={known(committee.income)} contribution={billingPending ? null : known(committee.margin)} personalCents={reportEurosToCents(committee.personalPool)} afterPersonalCents={billingPending ? null : reportEurosToCents(committee.afterPersonal)} personalState={state} basis="CONSOLIDATED" />}
      {view === 'resumen' && !businessBlocks && !committee && mode === 'real' && <EscenarioPlantilla key={period} month={period} income={cur.income} contribution={cur.margin} personalCents={report.summary?.month?.allocatedPersonalCents ?? null} afterPersonalCents={report.summary?.month?.afterPersonalCents ?? null} personalState={report.summary?.month?.personalState} />}
      {view === 'resumen' && !businessBlocks && <Resumen report={report} mode={mode} groups={groups} months={months} mi={mi} showAlerts={showAlerts} showClients={showClients} goProduct={p => { setOpenProd(p); go('productos'); }} />}
      {view === 'productos' && <Productos report={report} mode={mode} months={months} mi={mi} openProd={openProd} setOpenProd={setOpenProd} showClients={showClients} abrir={setDesg} />}
      {view === 'clientes' && <Clientes key={preset.n} report={report} mode={mode} preset={preset} abrir={setDesg} />}
      {desg && <Desglose month={period} sel={desg} snapshotId={report.snapshot?.id} onClose={() => setDesg(null)} />}
      {view === 'meses' && <Meses report={report} mode={mode} months={months} mi={mi} />}
      {view === 'alertas' && <><MarginAlertsPanel key={`${period}-${mode}`} report={busy || error ? null : report} /><Alertas report={report} groups={groups} focusType={focusType} mutate={mutate} busy={!!busy} readOnly={readOnly} showClients={showClients} /></>}
      {view === 'excel' && <Excel report={report} mode={mode} />}
      {(view === 'reglas' || view === 'estado') && <section className="view">
        <div className="panel"><div className="row" style={{ justifyContent: 'space-between' }}><h2>{view === 'reglas' ? 'Reglas y costes de proveedor' : 'Estado de las sincronizaciones'}</h2><button type="button" className="btn small" onClick={() => go('resumen')}>Volver al resumen</button></div>
          <div className="legacy" style={{ marginTop: 10 }}>{readOnly ? <ReadOnlyRecords report={report} view={view} /> : view === 'reglas'
            ? <><p className="muted">Las reglas dicen a qué producto va cada factura de proveedor; los costes de Vola son los que paga otra sociedad del grupo. Cada cambio crea una versión nueva y se conserva la anterior.</p><RulesEditor report={report} mutate={mutate} busy={!!busy} /><ExternalCostsEditor report={report} mutate={mutate} busy={!!busy} /></>
            : <SystemState report={report} busy={!!busy} sync={sync} />}</div></div></section>}
    </main>
    <Toast text={message} />
  </IoShell>;
}

/** Read-only alternatives never mount editors or the manual-sync control. */
function ReadOnlyRecords({ report, view }: { report: Report; view: 'reglas' | 'estado' }) {
  const tables = view === 'reglas' ? [
    { title: 'Reglas del informe guardado', rows: array(report.rules) },
    { title: 'Costes externos del informe guardado', rows: array(report.externalCosts) },
    { title: 'Historial de reglas', rows: array(report.ruleHistory) },
    { title: 'Historial de costes externos', rows: array(report.externalCostHistory) },
  ] : [
    { title: 'Registro de ejecuciones guardadas', rows: array(report.runs).slice().reverse() },
    { title: 'Informes y cierres guardados', rows: array(report.snapshots) },
  ];
  return <><p className="muted">Consulta de registros guardados. No hay recálculos, cierres, sincronizaciones ISP ni cron habilitados en producción.</p>{tables.map(table => <section key={table.title}><h3>{table.title}</h3><FilterTable rows={table.rows} pageSize={10} rowKey={r => String(r.id ?? `${r.key}:${r.version}`)} ariaLabel={table.title} cols={[
    { key: 'key', label: 'Registro', render: r => String(r.key ?? r.process ?? r.kind ?? '—') },
    { key: 'provider', label: 'Proveedor / mes', render: r => String(r.provider ?? r.proveedor ?? r.proveedorNombre ?? r.month ?? r.mes ?? '—') },
    { key: 'status', label: 'Estado / versión', render: r => String(r.estado ?? r.status ?? r.version ?? '—') },
    { key: 'createdAt', label: 'Fecha', render: r => r.createdAt ? new Date(r.createdAt).toLocaleString('es-ES') : '—' },
  ]} /></section>)}</>;
}

/* ───────────── Alertas (marcado .alert de la maqueta) ───────────── */
function AlertRow({ g, label, onClick, open }: { g: AlertGroup; label: string; onClick: () => void; open?: boolean }) {
  return <div className={`alert ${g.level === 'bad' ? 'bad' : g.level === 'info' ? 'info' : ''}`}><div className="n">{g.count.toLocaleString('es-ES')}</div><div><div className="t">{g.title}</div><div className="w">{g.todo}{g.summary ? ` (${g.summary})` : ''}</div></div><button className="btn small" type="button" aria-expanded={open} onClick={onClick}>{label}</button></div>;
}

/* ───────────── Resumen ───────────── */
function CommitteeResumen({ report, metric }: { report: Report; metric: CommitteeMetric }) {
  const rows: [string, CommitteeMetric | null][] = [['IO telecom y otros', report.summary?.ioTelecom ?? null], ['Draxton (grupo)', report.summary?.draxtonGroup ?? null], ['Consolidado', metric]];
  const gaps = [...new Set(technicalGaps(metric).map(committeeGap))];
  const billingNotice = draxtonBillingNotice(report.period, report.draxtonBillingSource);
  return <section className="view" aria-label="Resumen consolidado para comité"><div className="panel">
    <h2>IO telecom y otros + Draxton (grupo) · {monthLabel(report.period)}</h2>
    <p className="help">Margen antes de personal. La bolsa se reparte con los pesos vigentes de facturación y contratos: Internet Draxton en su grupo y el resto en IO telecom. Las dos partes suman la bolsa consolidada y se restan una sola vez, fuera del coste.</p>
    {metric.billingPending === true && <Note><b>Mes abierto: falta facturación de Draxton.</b> Ingreso cargado y costes conocidos: carga parcial. El margen y el resultado después de personal quedan pendientes hasta completar la facturación; no se interpretan como pérdidas del mes.</Note>}
    {committeeState(metric) === 'ESTIMADO' && <Note><b>ESTIMADO, no REAL.</b> Si falta el coste empresa exacto del mes, Área 5 aporta el promedio disponible hasta ese mes. Octubre y noviembre sin nómina exacta no acreditan coste real.</Note>}
    {committeeState(metric) === 'PENDIENTE' && !metric.billingPending && <Note><b>Pendiente · cifras incompletas.</b> Se muestran costes conocidos y márgenes provisionales sobre esos costes, no un margen REAL. Los datos ausentes permanecen pendientes; no se sustituyen por cero. El margen definitivo puede cambiar al cubrir los huecos.</Note>}
    {gaps.length > 0 && <div className="small" role="note"><b>Falta por cubrir:</b><ul>{gaps.map(gap => <li key={gap}>{gap}</li>)}</ul></div>}
    <div className="tablewrap"><table aria-label="IO telecom, Draxton grupo y consolidado"><thead><tr><th>Ámbito</th><th className="n">Ingreso</th><th className="n">Coste</th><th className="n">Margen antes de personal</th><th className="n">Margen %</th><th>Estado / fuente</th><th className="n">Bolsa de personal</th><th className="n">Después de personal</th><th className="n">Después de personal %</th></tr></thead><tbody>
      {rows.map(([label, row]) => <tr key={label} className={label === 'Consolidado' ? 'tot' : undefined}><td>{label}</td><td className="n">{committeeMoney(row?.income)}{row?.billingPending && <div className="small muted">Carga parcial</div>}</td><td className="n">{row?.billingPending ? <>{committeeMoney(row.knownCost ?? row.cost)}<div className="small muted">Costes conocidos · carga parcial</div></> : committeeValue(row, 'cost', 'knownCost')}</td><td className="n">{committeeValue(row, 'margin', 'provisionalMargin')}</td><td className="n">{committeeValue(row, 'marginPct', 'provisionalMarginPct', true)}</td><td style={{ whiteSpace: 'normal', minWidth: 180 }}><span className={`pill ${committeeState(row) === 'REAL' && !row?.billingPending ? 'ok' : 'mod'}`}>{committeeStateLabel(row)}</span><div className="small muted">{committeeBasisLabel(row)}</div><details className="small"><summary>Detalle técnico</summary><div>Estado: <code>{row?.state ?? 'PENDIENTE'}</code></div><div>Fuente:</div><ul>{technicalBasis(row).map((code, i) => <li key={i}><code>{code}</code></li>)}</ul><div>Brechas:</div><ul>{technicalGaps(row).map((code, i) => <li key={i}><code>{code}</code></li>)}</ul></details></td><td className="n">{committeeMoney(row?.personalPool)}</td><td className="n">{committeeValue(row, 'afterPersonal', 'afterPersonalProvisional')}</td><td className="n">{committeeValue(row, 'afterPersonalMarginPct', 'afterPersonalProvisionalMarginPct', true)}</td></tr>)}
    </tbody></table></div>
    {billingNotice && <p className="small" role="note" aria-label="Fuente de facturación Draxton">{billingNotice}</p>}
    {billingNotice && <details className="small"><summary>Detalle técnico</summary><div>Mes de cabeceras: {report.draxtonBillingSource.month}</div><div>Base de periodo: <code>{report.draxtonBillingSource.periodBasis}</code></div><div>Detalle de líneas: <code>{report.draxtonBillingSource.detailStatus}</code></div><div>Libro general activado: No</div></details>}
    <p className="small muted">{DRAXTON_SCOPE_TEXT}</p>
    <p className="small muted">Proyectos de Draxton se muestran aparte y no entran en margen recurrente ni bolsa.</p>
    <p className="small muted">Ingreso: fuente actual 299/devengo{billingNotice ? ' más la asignación mensual declarada de cabeceras Draxton de noviembre, como referencia desactivable' : ''}; NO libro completo de ISP como fuente general. Coste Draxton (grupo): personal del módulo, proveedores y guardias de referencia estimadas. Estas guardias no son un coste real documentado. La comisión comercial se presenta según el informe del grupo; no es otro ingreso que sumar.</p>
    <p className="small muted">IO telecom y otros conserva todos los demás productos canónicos, incluidos los servicios IT ajenos a Draxton. Ningún ingreso se excluye para mejorar el porcentaje. Las referencias de Personal, proveedores y guardias siguen estimadas cuando no existe documento exacto del mes.</p>
    <p className="small muted">Sólo bolsas agregadas, sin costes individuales. El desglose anterior por producto/proveedor se mantiene para contraste y no es el titular consolidado.</p>
  </div></section>;
}

function Resumen({ report, mode, groups, months, mi, showAlerts, showClients, goProduct }: { report: Report; mode: Mode; groups: AlertGroup[]; months: string[]; mi: number; showAlerts: (t?: string) => void; showClients: (p: { prod?: string; flag?: string }) => void; goProduct: (p: string) => void }) {
  const period = report.period;
  const committee = committeeOf(report, mode);
  const data: MV[] = months.map(m => {
    const ps = monthProducts(report, m);
    if (m > period) { const i = ps.reduce((t, p) => t + (numeric(p.forecastIncome ?? p.contractedIncome) ?? 0), 0); const c = ps.reduce((t, p) => t + (numeric(p.rawCost ?? p.cost) ?? 0) + (numeric(p.rawEstimatedCost ?? p.estimatedCost) ?? 0), 0); return { i: ps.length ? i : null, c: ps.length ? c : null, e: 0, forecast: true }; }
    const t = totalsOf(ps, mode); return t.hasData ? { i: t.income, c: t.cost, e: t.costEst, forecast: false } : { i: null, c: null, e: 0, forecast: false };
  });
  const rank: RankRow[] = array(report.products).map(p => { const t = rowTotals(p, mode); return { p: String(p.product), mm: t.margin ?? NaN, mp: f100(t.marginPct), e: t.costEst }; }).filter(r => Number.isFinite(r.mm) && Math.abs(r.mm) > 0.5).sort((a, b) => b.mm - a.mm);
  const top = groups.filter(g => g.level !== 'info').concat(groups.filter(g => g.level === 'info')).slice(0, 5);
  const n = data[mi + 1], d = data[mi + 2]; const baja = groups.find(g => g.type === 'ESTADO_CONTRADICTORIO' || g.type === 'BAJA_FACTURADA');
  const open = (g: AlertGroup) => (g.type === 'MARGEN_NEGATIVO' ? showClients({ flag: 'neg' }) : showAlerts(g.type));
  return <section className="view">
    <div className="grid3">
      <div className="panel"><h2>Últimos 12 meses</h2>
        {committee && <p className="help">Desglose anterior/proveedor: desglose de costes de proveedor, antes de Draxton (grupo) y de la bolsa de personal. No es la serie del consolidado.</p>}
        <div className="legend"><span><i style={{ background: 'var(--before)' }} />Ingreso</span><span><i style={{ background: 'var(--accent)' }} />Coste</span><span><i style={{ background: 'var(--good)' }} />Margen %</span><span><i style={{ background: 'var(--warn)', opacity: .5 }} />Previsión</span></div>
        <Trend data={data} cur={mi} /></div>
      <div style={{ display: 'grid', gap: 18, minWidth: 0 }}>
        <div className="panel"><h2>Lo que hay que mirar</h2>
          <div className="alerts">{top.map(g => <AlertRow key={g.type} g={g} label={g.type === 'MARGEN_NEGATIVO' ? 'Ver clientes' : report.readOnly ? 'Ver alertas' : 'Ver y resolver'} onClick={() => open(g)} />)}{!top.length && <div className="empty">No hay nada pendiente de revisar.</div>}</div>
          <p className="small muted" style={{ margin: '10px 0 0' }}><a href="#alertas" onClick={e => { e.preventDefault(); showAlerts(); }}>Ver todas las alertas</a></p></div>
        {n && d && n.i != null && <div className="panel"><h2>Previsión {MESES_LARGO[mi + 1]}–{MESES_LARGO[mi + 2]}</h2><p className="help">Con la cuota actual. Puede cambiar.</p>
          <div className="tablewrap" style={{ border: 0 }}><table><thead><tr><th /><th className="n">{cap(MESES[mi + 1])}</th><th className="n">{cap(MESES[mi + 2])}</th></tr></thead><tbody>
            <tr><td>Ingreso</td><td className="n">{eur(n.i)}</td><td className="n">{eur(d.i)}</td></tr><tr><td>Coste</td><td className="n">{eur(n.c)}</td><td className="n">{eur(d.c)}</td></tr>
            <tr><td>Margen</td><td className="n"><Chip m={mg(n.i, n.c)} /></td><td className="n"><Chip m={mg(d.i, d.c)} /></td></tr></tbody></table></div>
          {baja && <p className="small" style={{ margin: '8px 0 0', color: 'var(--bad)' }}>Hay {baja.count} contrato{baja.count > 1 ? 's' : ''} con fecha de baja dudosa: pueden dejar coste sin ingreso. Mira Alertas.</p>}</div>}
      </div>
    </div>
    <div className="panel"><h2>Margen por producto en {MESES_LARGO[mi]}</h2><p className="help">{committee && 'Desglose anterior/proveedor, antes de Draxton (grupo) y de la bolsa de personal. '}Ordenado por margen en euros. Pulsa un producto para ver sus clientes.</p><Rank rows={rank} onPick={goProduct} /></div>
    <details className="how"><summary>{committee ? 'Cómo se calcula el desglose anterior/proveedor' : 'Cómo se calcula'}</summary><ul className="clean small" style={{ marginTop: 8 }}>
      <li><b>Facturado:</b> lo que se ha facturado de cada servicio en su mes. <b>Contratado:</b> la cuota mensual de los contratos activos.</li>
      <li><b>Coste:</b> facturas de proveedor del mes. Si falta una factura, se estima con la última conocida y se marca con un punto ámbar.</li>
      <li><b>Fiabilidad del dato:</b> qué parte del coste viene de facturas reales.</li>
      <li>Es margen de contribución: no incluye personal, oficina ni estructura.</li></ul></details>
  </section>;
}

/* ───────────── Por producto ───────────── */
function Productos({ report, mode, months, mi, openProd, setOpenProd, showClients, abrir }: { report: Report; mode: Mode; months: string[]; mi: number; openProd: string | null; setOpenProd: (p: string | null) => void; showClients: (p: { prod?: string }) => void; abrir: Abrir }) {
  const period = report.period; const prevM = shiftMonth(period, -1);
  const pr18 = pr18DetailsEnabled(report, mode);
  const zoomRows = pr18 ? zoomCustomerInvoicesForMonth(report, period) : [];
  const rows = array(report.products).map(p => ({ p, name: String(p.product), t: rowTotals(p, mode) })).filter(r => (r.t.income ?? 0) !== 0 || (r.t.cost ?? 0) !== 0 || (pr18 && r.name === 'Zoom' && zoomRows.length > 0)).sort((a, b) => (b.t.margin ?? -1e12) - (a.t.margin ?? -1e12));
  const legacyTot = totalsOf(rows.map(r => r.p), mode);
  const native = mode==='real' && report.meetingProjection ? report.summary?.month : null;
  const tot = native ? {...legacyTot,income:numeric(native.income),cost:numeric(native.cost),margin:numeric(native.margin),marginPct:numeric(native.marginPct)} : legacyTot;
  return <section className="view"><div className="panel"><h2>Por producto · {MESES_LARGO[mi]} {period.slice(0, 4)}</h2><p className="help">Pulsa una fila para ver los clientes de ese producto. Las cifras subrayadas (ingreso, coste y contratos) se pueden pulsar para ver de dónde salen.</p>
    {mode === 'real' && <BilledIncomeCoverageNote control={report.controls?.billedIncome} />}
    {array(report.controls?.productAdjustments).map((adjustment, index) => <p className="note" role="note" key={index}><b>Ajuste entre productos · {String(adjustment.tariff)}:</b> {String(adjustment.fromProduct)} −{eur(numeric(adjustment.income), 2)} → {String(adjustment.toProduct)} +{eur(numeric(adjustment.income), 2)}. Reclasificación autorizada por Víctor; facturación global y cinco bloques idénticos. Importe agregado sin redondear: {numeric(adjustment.rawIncome)?.toLocaleString('es-ES', { maximumFractionDigits: 6 })} €.</p>)}
    <div className="tablewrap"><table><thead><tr><th>Producto</th><th className="n">Ingreso</th><th className="n">Coste</th><th className="n">Contratos</th><th className="n">Margen</th><th className="n">Margen %</th><th className="n hide-sm">vs mes anterior</th><th className="hide-sm">12 meses</th></tr></thead><tbody>
      {rows.map(r => { const mpv = f100(r.t.marginPct); const prevItem = monthProducts(report, prevM).find(x => x.product === r.name); const ppv = prevItem ? f100(rowTotals(prevItem, mode).marginPct) : null; const open = openProd === r.name;
        const spark = months.map(m => f100(productMonthMargin(report, r.name, m, mode).value));
        const reclassified = array(report.controls?.productAdjustments).some(a => a.fromProduct === r.name || a.toProduct === r.name);
        const invoiceZoom = pr18 && r.name === 'Zoom';
        const attribution = open && mode === 'real' && ['Acens', 'Google Workspace', 'Cloud 101', 'Dominios'].includes(r.name) ? productCostAttribution(report, r.name, mode) : null;
        return <Fragment key={r.name}>
          <tr className="rowclick" onClick={() => setOpenProd(open ? null : r.name)}><td>{open ? '▾' : '▸'} {r.name}</td><td className="n">{mode === 'real' ? <Lnk title="Ver las líneas de factura que suman este ingreso" onClick={() => abrir({ tipo: 'producto', clave: r.name, nombre: r.name, vista: 'facturado', cifraTabla: r.t.income })}>{eur(r.t.income)}</Lnk> : eur(r.t.income)}</td><td className="n">{mode === 'real' ? <Lnk title="Ver de qué facturas de proveedor sale este coste" onClick={() => abrir({ tipo: 'producto', clave: r.name, nombre: r.name, vista: 'coste', cifraTabla: r.t.cost })}>{eur(r.t.cost)}</Lnk> : eur(r.t.cost)}{r.t.estimated && mode === 'real' && <Dot />}</td><td className="n">{invoiceZoom ? <span className="small muted">— por factura/cliente</span> : numeric(r.p.contracts) !== null ? <Lnk title="Ver la lista de contratos" onClick={() => abrir({ tipo: 'producto', clave: r.name, nombre: r.name, vista: 'contratos', cifraTabla: numeric(r.p.contracts) })}>{Number(r.p.contracts).toLocaleString('es-ES')}</Lnk> : <span className="muted">sin dato</span>}</td><td className="n">{eur(r.t.margin)}</td><td className="n"><Chip m={mpv} /></td>
            <td className="n hide-sm">{reclassified || mpv == null || ppv == null ? '—' : <span className={mpv >= ppv ? 'up' : 'down'}>{mpv >= ppv ? '▲' : '▼'} {Math.abs((mpv - ppv) * 100).toLocaleString('es-ES', { maximumFractionDigits: 1 })} pts</span>}</td><td className="hide-sm">{reclassified ? <span className="small muted">Ajuste de clasificación · serie homogénea en modo año</span> : <Spark vals={spark} cur={mi} />}</td></tr>
          {open && invoiceZoom && <tr className="sub"><td colSpan={8} className="muted">Zoom se consulta por factura/cliente, no por contratos. <a href="#pr18-zoom-title">Ver Zoom por cliente y sus facturas</a>; coste y margen sin compra acreditada permanecen pendientes.</td></tr>}
          {attribution && <ProductCostAttribution attribution={attribution} />}
          {open && !invoiceZoom && <tr className="sub"><td colSpan={8}>{array(r.p.sources).length || array(report.clients).some(c => array(c.contracts).some(k => k.product === r.name)) ? <ProductContracts key={`${r.name}-${mode}`} report={report} product={r.p} mode={mode} /> : <span className="muted">Sin contratos asociados ni fuentes de coste disponibles en el listado (ingreso por serie o comisión).</span>}</td></tr>}
        </Fragment>; })}
      <tr className="tot"><td>Total</td><td className="n">{eur(tot.income)}</td><td className="n">{eur(tot.cost)}</td><td /><td className="n">{eur(tot.margin)}</td><td className="n"><Chip m={f100(tot.marginPct)} /></td><td className="hide-sm" /><td className="hide-sm" /></tr></tbody></table></div></div>
    {mode === 'real' && <StructureGroupPanel report={report.controls?.structure} period={period} />}
    {pr18 && <Pr18Details period={period} zoomRows={zoomRows} subgroups={pr18DraxtonTelecomSubgroups(report, period)} />}
  </section>;
}

/** Fuentes del modo facturado: el estado y el método se conservan literalmente. */
function ContractSources({ contract, provider = '' }: { contract: Row; provider?: string }) {
  return <ContractSourceList contract={contract} provider={provider} />;
}

function ProductContracts({ report, product, mode }: { report: Report; product: Row; mode: Mode }) {
  const [provider, setProvider] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{ k: string; dir: 'asc' | 'desc' }>({ k: 'i', dir: 'desc' });
  const name = String(product.product), real = mode === 'real';
  const allContracts = array(report.clients).flatMap(c => visibleContracts(array(c.contracts), { product: name }).map(x => x.contract));
  const providers = [...new Set([...array(product.sources), ...allContracts.flatMap(k => costSources(k))].map(costProvider))].sort((a, b) => a.localeCompare(b, 'es'));
  const selectedProvider = real ? provider : '';
  const hideMargin = (k: Row) => !!selectedProvider || contractCostInDraxtonGroup(report, k, mode);
  const displayReport = { ...report, clients: reconciliationDisplayClients(report, array(report.clients), mode) };
  const clients = sortContractRows(productClients(displayReport, name, mode, selectedProvider).map(c => ({ ...c, totals: selectionPresentation(c.contracts, mode) })), sort, c => {
    const inGroup = clientCostInDraxtonGroup(report, { ...c.client, contracts: c.contracts }, mode);
    if (sort.k === 'name') return c.name;
    if (sort.k === 'm' || sort.k === 'mp') return selectedProvider || inGroup ? null : sort.k === 'm' ? c.totals.margin : c.totals.marginPct;
    return sort.k === 'c' ? selectedProvider ? sourceTotal(c.sources) : displayedContractCost(c.totals.cost, c.contracts, mode) : c.totals.income;
  });
  const residual = real ? unallocatedSources(product, array(report.clients).flatMap(c => array(c.contracts)), selectedProvider) : [];
  const totals = selectionPresentation(clients.flatMap(c => c.contracts), mode);
  const selectedCost = sourceTotal(clients.flatMap(c => c.sources));
  const group = clients.some(c => clientCostInDraxtonGroup(report, { ...c.client, contracts: c.contracts }, mode));
  const toggle = (code: string) => setOpen(prev => { const next = new Set(prev); next.has(code) ? next.delete(code) : next.add(code); return next; });
  const onSort = (k: string) => setSort(s => s.k === k ? { k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: k === 'name' ? 'asc' : 'desc' });
  const header = (field: string, label: string, n = true, disabled = false) => <ContractSortHeader sort={sort} field={field} numeric={n} disabled={disabled} onSort={onSort}>{label}</ContractSortHeader>;
  const pending = selectedProvider ? <span className="contract-pending">Margen pendiente · coste parcial</span> : null;
  return <div>
    {name === 'Red propia' && <RedProviderTable report={report} mode={mode} />}
    {real && <div className="row" style={{ marginBottom: 10 }}><label>Proveedor de coste <select className="f" aria-label={`Proveedor de coste · ${name}`} value={provider} onChange={e => setProvider(e.target.value)}><option value="">Todos los proveedores de coste</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label></div>}
    <p className="help">Sólo contratos de {name}. {selectedProvider ? 'Ingreso de los contratos con fuentes del proveedor seleccionado y coste parcial de esas fuentes. Margen oculto: faltan los demás proveedores.' : 'Subtotales de contratos visibles; el coste sin repartir se muestra aparte y no se asigna a clientes.'}</p>
    <ContractTable label={`Clientes y contratos · ${name}`}><thead><tr>{header('name', 'Cliente / contrato', false)}<th scope="col">Tarifa</th><th scope="col" className="n">Mb</th>{header('i', 'Ingreso')}{header('c', selectedProvider ? 'Coste parcial seleccionado' : 'Coste')}{header('m', 'Margen €', true, !!selectedProvider)}{header('mp', 'Margen %', true, !!selectedProvider)}</tr></thead><tbody>
      {clients.map(c => { const expanded = open.has(c.code), inGroup = clientCostInDraxtonGroup(report, { ...c.client, contracts: c.contracts }, mode); return <Fragment key={c.code}>
        <tr><td><button className="expand" type="button" aria-label={`Ver contratos de ${c.name} · ${c.code}`} aria-expanded={expanded} onClick={() => toggle(c.code)}>{expanded ? '▾' : '▸'}</button> {c.name}{real && <ReconciliationSourceNote row={c.client} />}<ContractInfo label={`Información del cliente ${c.name} · ${c.code}`} contracts={c.contracts} real={real} provider={selectedProvider}><div>Código {c.code}</div>{real && hasProportionalCost({ contracts: c.contracts }) && <div>{PROPORTIONAL_COST_LABEL}</div>}</ContractInfo><ReconciliationGroupMembers client={c.client} /><div className="contract-meta">{c.contracts.length} contratos</div></td><td>—</td><td className="n">—</td><td className="n"><span className="contract-money">{clientMoney(c.totals.income)}</span><ContractIncomeNote noIncome={c.totals.noIncome} /></td><td className="n">{inGroup && (c.totals.cost === 0 || c.totals.cost === null) && !selectedProvider ? <DraxtonGroupCostNote /> : <ContractCost client value={selectedProvider ? sourceTotal(c.sources) : displayedContractCost(c.totals.cost, c.contracts, mode)} basis={!selectedProvider && c.totals.missingMatrix === c.contracts.length && (c.totals.cost === null || c.totals.cost === 0) ? 'NO_MATRIX' : null} />}<ProvisionalCost estimated={real && c.totals.estimated} /></td><td className="n"><span className="contract-money">{clientMoney(selectedProvider || inGroup ? null : c.totals.margin)}</span>{pending}{!selectedProvider && !inGroup && <PartialMarginNote {...c.totals} />}</td><td className="n"><ContractPercent value={selectedProvider || inGroup ? null : c.totals.marginPct} /></td></tr>
        {expanded && sortedContracts(c.contracts, mode, sort, k => k, hideMargin).map((k, i) => { const t = contractPresentation(k, mode), kGroup = contractCostInDraxtonGroup(report, k, mode); return <tr className="sub" key={`${k.contractCode}-${i}`}><td><ContractIdentity contract={k} real={real} provider={selectedProvider}>{real && hasProportionalCost(k) && <div>{PROPORTIONAL_COST_LABEL}</div>}</ContractIdentity></td><td>{String(k.tariff ?? '—')}</td><td className="n">{contractMbps(k) ?? '—'}</td><td className="n"><span className="contract-money">{contractMoney(t.income)}</span><ContractIncomeNote noIncome={t.noIncome} /></td><td className="n">{kGroup && (t.cost === 0 || t.cost === null) && !selectedProvider ? <DraxtonGroupCostNote /> : <ContractCost value={selectedProvider ? sourceTotal(costSources(k, selectedProvider)) : t.displayedCost} basis={selectedProvider ? null : t.costBasis} />}<ProvisionalCost estimated={real && t.estimated} /><ContractRedCostNote note={t.redCostNote} /></td><td className="n"><span className="contract-money">{contractMoney(selectedProvider || kGroup ? null : t.margin)}</span>{pending}</td><td className="n"><ContractPercent value={selectedProvider || kGroup ? null : t.marginPct} /></td></tr>; })}
      </Fragment>; })}
      {!clients.length && <tr><td colSpan={7} className="empty">Sin contratos asociados en este ámbito (ingreso por serie o comisión, o sin fuentes del proveedor).</td></tr>}
      {!!clients.length && <tr className="tot"><td colSpan={3}>Subtotal contratos visibles · {clients.length} clientes</td><td className="n">{eur(totals.income, 2)}<ContractIncomeNote noIncome={totals.noIncome} /></td><td className="n">{eur(selectedProvider ? selectedCost : group && totals.cost === 0 ? null : totals.cost, 2)}</td><td className="n">{eur(selectedProvider || group ? null : totals.margin, 2)}{pending}{!selectedProvider && !group && <PartialMarginNote {...totals} />}</td><td className="n"><ContractPercent value={selectedProvider || group ? null : totals.marginPct} /></td></tr>}
    </tbody></ContractTable>
    {real && <details className="how" open><summary>Costes sin repartir · saldo de fuentes del producto menos fuentes asignadas a contratos</summary><p className="small muted">Saldo aritmético del reparto disponible, no casado documental ni margen individual. Nulos y fuentes sin localizador quedan pendientes; los abonos mantienen su signo.</p><div className="tablewrap"><table aria-label={`Costes sin repartir · ${name}`}><thead><tr><th>Proveedor / componente</th><th>Fuente / estado</th><th className="n">Producto</th><th className="n">Asignado</th><th className="n">Sin repartir</th></tr></thead><tbody>{residual.map(r => <tr key={r.key}><td>{costProvider(r.source)}{r.source.component && <div>{String(r.source.component)}</div>}</td><td style={{ whiteSpace: 'normal' }}>{String(r.source.description ?? r.source.source ?? 'Fuente legacy sin localizador')} · {String(r.source.status ?? 'estado pendiente')}</td><td className="n">{eur(r.total, 2)}</td><td className="n">{eur(r.allocated, 2)}</td><td className="n">{r.residual === null ? 'pendiente' : eur(r.residual, 2)}</td></tr>)}{!residual.length && <tr><td colSpan={5} className="muted">Sin fuentes disponibles en este ámbito; saldo pendiente.</td></tr>}</tbody></table></div></details>}
  </div>;
}

/* ───────────── Por cliente ───────────── */
const PS = 40;
function Clientes({ report, mode, preset, abrir }: { report: Report; mode: Mode; preset: Preset; abrir: Abrir }) {
  const [q, setQ] = useState(''); const [tipo, setTipo] = useState(''); const [prod, setProd] = useState(preset.prod ?? ''); const [flag, setFlag] = useState(preset.flag ?? '');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(0); const [sort, setSort] = useState<{ k: string; dir: 'asc' | 'desc' }>({ k: 'i', dir: 'desc' }); const [open, setOpen] = useState<Set<string>>(new Set());
  const scoped = !!prod || !!category;
  const catalog = array(report.productCatalog);
  const all = useMemo(() => reconciliationDisplayClients(report, array(report.clients), mode).map((c, index) => {
    const selected = visibleContracts(array(c.contracts), { product: prod, category }, array(report.productCatalog));
    const contracts = selected.map(x => x.contract), visibleClient = { ...c, contracts };
    const presentation = selectionPresentation(contracts, mode);
    const monthlyKnown = mode === 'real' && !contracts.some(k => k.financialProjection === 'NATIVE_INVOICE_LEDGER_ONCE');
    const t = scoped ? presentation : monthlyKnown ? clientPresentation(c, mode) : rowTotals(c, mode);
    const hasRed = mode === 'real' && contracts.some(k => k.product === 'Red propia');
    const group = clientCostInDraxtonGroup(report, visibleClient, mode);
    return { c, selected, code: String(c.clientCode ?? `sin-codigo-${index}`), name: String(c.clientName), tipo: clientTipo(c), n: contracts.length,
      i: t.income, co: group && t.cost === 0 ? null : t.cost, m: group ? null : monthlyKnown || hasRed ? presentation.margin : t.margin,
      mp: group || hasRed && t.income === 0 ? null : monthlyKnown || hasRed ? presentation.marginPct : t.marginPct,
      est: t.estimated, group, presentation: !scoped && monthlyKnown ? t as ReturnType<typeof clientPresentation> : presentation,
      hasRed, monthlyKnown, noIncome: hasRed && t.income === 0, logicalGroup: c.reconciliationLogicalGroup === true,
      proportional: mode === 'real' && hasProportionalCost(visibleClient) };
  }).filter(r => r.n), [report, mode, prod, category, scoped]);
  const names = useMemo(() => Array.from(new Set(array(report.clients).flatMap(c => array(c.contracts).map(k => String(k.product))))).sort((a, b) => a.localeCompare(b, 'es')), [report]);
  const needle = q.trim().toLowerCase();
  let rows = all.filter(r => (!tipo || r.tipo === tipo || r.logicalGroup && array(r.c.reconciliationMembers).some(c => clientTipo(c) === tipo)) && (!needle || r.name.toLowerCase().includes(needle) || r.code.toLowerCase().includes(needle) || array(r.c.reconciliationMembers).some(c => `${c.clientCode} ${c.clientName}`.toLowerCase().includes(needle)) || r.selected.some(({ contract: k }) => String(k.contractCode ?? '').toLowerCase().includes(needle))));
  if (flag === 'neg') rows = rows.filter(r => (r.m ?? 0) < 0);
  if (flag === 'low') rows = rows.filter(r => r.mp != null && r.mp >= 0 && r.mp <= 25);
  rows = sortContractRows(rows, sort, r => sort.k === 'name' ? r.name : sort.k === 'm' ? r.m : sort.k === 'mp' ? r.mp : sort.k === 'c' ? displayedContractCost(r.co, r.selected.map(x => x.contract), mode) : r.i);
  const pages = Math.max(1, Math.ceil(rows.length / PS)); const pg = Math.min(page, pages - 1);
  const monthlyKnown = mode === 'real' && rows.every(r => r.monthlyKnown);
  const marginRows = monthlyKnown ? rows.filter(r => !r.group) : rows;
  const excludedGroupClients = monthlyKnown ? rows.filter(r => r.group).length : 0;
  const subtotalPresentation = selectionPresentation(marginRows.flatMap(r => r.selected.map(x => x.contract)), mode);
  const subtotalSum = monthlyKnown ? sumKnownAmounts : sumNullable;
  // All filtered rows, not just the current page; unscoped income includes the client aggregate.
  const subtotal = { income: subtotalSum(rows.map(r => r.i)), cost: subtotalSum(rows.map(r => r.co)),
    margin: monthlyKnown || rows.some(r => r.hasRed) && !rows.some(r => r.group) ? subtotalPresentation.margin : sumNullable(rows.map(r => r.m)) };
  const onSort = (k: string) => setSort(s => s.k === k ? { k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { k, dir: k === 'name' ? 'asc' : 'desc' });
  const th = (k: string, l: string, n = true) => <ContractSortHeader sort={sort} field={k} numeric={n} onSort={onSort}>{l}</ContractSortHeader>;
  const toggle = (code: string) => setOpen(s => { const x = new Set(s); if (x.has(code)) x.delete(code); else x.add(code); return x; });
  return <section className="view"><div className="panel"><h2>Por cliente</h2><p className="help">{mode === 'real' ? 'Ingreso facturado y coste asignado en el mes.' : 'Cuota mensual contratada y coste asignado.'} Pulsa la flecha de un cliente para ver sus contratos. {scoped ? 'Ámbito filtrado: cifras y expansión incluyen sólo los contratos del producto y categoría seleccionados. Subtotales de coste asignado; el coste sin repartir queda en Por producto.' : 'Las cifras subrayadas abren el desglose del cliente completo.'}</p>
    {mode === 'real' && <BilledIncomeCoverageNote control={report.controls?.billedIncome} />}
    <div className="row" style={{ marginBottom: 10 }}>
      <input className="search" type="search" placeholder="Buscar cliente o contrato" aria-label="Buscar cliente o contrato" value={q} onChange={e => { setQ(e.target.value); setPage(0); }} />
      <select className="f" aria-label="Tipo de cliente" value={tipo} onChange={e => { setTipo(e.target.value); setPage(0); }}><option value="">Todos los tipos</option><option value="E">Empresas</option><option value="R">Particulares</option><option value="P">Sector público</option></select>
      <select className="f" aria-label="Categoría de producto" value={category} onChange={e => { setCategory(e.target.value); setProd(''); setPage(0); }}><option value="">Todas las categorías</option>{categoryOptions(names, catalog).map(n => <option key={n}>{n}</option>)}</select>
      <select className="f" aria-label="Producto" value={prod} onChange={e => { setProd(e.target.value); setPage(0); }}><option value="">Todos los productos</option>{names.filter(n => matchesProduct(n, { category }, catalog)).map(n => <option key={n}>{n}</option>)}</select>
      <select className="f" aria-label="Margen" value={flag} onChange={e => { setFlag(e.target.value); setPage(0); }}><option value="">Todos</option><option value="neg">Margen negativo</option><option value="low">Margen bajo 0–25 %</option></select></div>
    <ContractTable label="Clientes y contratos · ámbito visible"><thead><tr>{th('name', 'Cliente / contrato', false)}<th scope="col">Tarifa</th><th scope="col" className="n">Mb</th>{th('i', 'Ingreso')}{th('c', 'Coste')}{th('m', 'Margen €')}{th('mp', 'Margen %')}</tr></thead><tbody>
      {rows.slice(pg * PS, pg * PS + PS).map(r => { const o = open.has(r.code); return <Fragment key={r.code}>
        <tr><td><button className="expand" type="button" aria-expanded={o} aria-label={`Ver contratos de ${r.name} · ${r.code}`} onClick={() => toggle(r.code)}>{o ? '▾' : '▸'}</button> {r.name}<ReconciliationGroupMembers client={r.c} />{mode === 'real' && <ReconciliationSourceNote row={r.c} />}<ContractInfo label={`Información del cliente ${r.name} · ${r.code}`} contracts={r.selected.map(x => x.contract)} real={mode === 'real'}><div>Código {r.code}</div><div>Tipo: {TIPO_NOMBRE[r.tipo]}</div>{r.proportional && <div>{PROPORTIONAL_COST_LABEL}</div>}<a className="btn small" href={`/admin/subida-precios?cliente=${encodeURIComponent(r.name)}`}>Simular subida</a></ContractInfo><div className="contract-meta">{scoped || r.logicalGroup ? <button className="lnk" type="button" onClick={() => toggle(r.code)}>{r.n}</button> : <Lnk title="Ver la lista de contratos" onClick={() => abrir({ tipo: 'cliente', clave: r.code, nombre: r.name, vista: 'contratos', cifraTabla: r.n })}>{r.n}</Lnk>} contratos · {TIPO_NOMBRE[r.tipo]}</div></td><td>—</td><td className="n">—</td><td className="n"><span className="contract-money">{mode === 'real' && !scoped && !r.logicalGroup ? <Lnk title="Ver las líneas de factura que suman este ingreso" onClick={() => abrir({ tipo: 'cliente', clave: r.code, nombre: r.name, vista: 'facturado', cifraTabla: r.i })}>{clientMoney(r.i)}</Lnk> : clientMoney(r.i)}</span><ContractIncomeNote noIncome={r.noIncome} /></td><td className="n">{r.group && r.co === null ? <DraxtonGroupCostNote /> : <>{r.presentation.missingMatrix === r.n && (r.co === null || r.co === 0) ? <ContractCost client value={null} basis="NO_MATRIX" /> : <span className="contract-money">{mode === 'real' && !scoped && !r.logicalGroup ? <Lnk title="Ver de qué facturas de proveedor sale este coste" onClick={() => abrir({ tipo: 'cliente', clave: r.code, nombre: r.name, vista: 'coste', cifraTabla: r.co })}>{clientMoney(displayedContractCost(r.co, r.selected.map(x => x.contract), mode))}</Lnk> : clientMoney(displayedContractCost(r.co, r.selected.map(x => x.contract), mode))}</span>}{r.group && <div><DraxtonGroupCostNote /></div>}</>}<ProvisionalCost estimated={r.est && mode === 'real'} /></td><td className="n"><span className="contract-money">{clientMoney(r.m)}</span>{r.group ? <span className="contract-pending">sin reparto individual acreditado</span> : <PartialMarginNote {...r.presentation} />}</td><td className="n"><ContractPercent value={r.mp} /></td></tr>
        {o && sortedContracts(r.selected, mode, sort, x => x.contract, k => contractCostInDraxtonGroup(report, k, mode)).map(({ contract: k, index: i }) => { const t = contractPresentation(k, mode); const group = contractCostInDraxtonGroup(report, k, mode); return <tr className="sub" key={`${k.contractCode}-${i}`}><td><ContractIdentity contract={k} real={mode === 'real'}>{mode === 'real' && hasProportionalCost(k) && <div>{PROPORTIONAL_COST_LABEL}</div>}</ContractIdentity></td><td>{String(k.tariff ?? '—')}</td><td className="n">{contractMbps(k) ?? '—'}</td><td className="n"><span className="contract-money">{contractMoney(t.income)}</span><ContractIncomeNote noIncome={t.noIncome} /></td><td className="n">{group && (t.cost === 0 || t.cost === null) ? <DraxtonGroupCostNote /> : <><ContractCost value={t.displayedCost} basis={t.costBasis} />{group && <div><DraxtonGroupCostNote /></div>}</>}<ProvisionalCost estimated={t.estimated && mode === 'real'} /><ContractRedCostNote note={t.redCostNote} /></td><td className="n"><span className="contract-money">{contractMoney(group ? null : t.margin)}</span></td><td className="n"><ContractPercent value={group ? null : t.marginPct} /></td></tr>; })}
        {o && mode === 'real' && r.selected.some(x => ['4922','4923'].includes(String(x.contract.contractCode))) && report.controls?.annualServices && <tr className="sub"><td colSpan={7}><AnnualServicesPanel services={report.controls.annualServices} /></td></tr>}
      </Fragment>; })}
      {!rows.length ? <tr><td colSpan={7} className="empty">Ningún cliente cumple el filtro.</td></tr> : <tr className="tot"><td colSpan={3}>Subtotal ámbito visible · {rows.length} clientes · {rows.reduce((n, r) => n + r.n, 0)} contratos</td><td className="n">{eur(subtotal.income, 2)}</td><td className="n">{eur(subtotal.cost, 2)}</td><td className="n">{eur(subtotal.margin, 2)}{(monthlyKnown || !rows.some(r => r.group)) && <PartialMarginNote {...subtotalPresentation} incomePending={Math.max(subtotalPresentation.incomePending, rows.reduce((n, r) => n + r.presentation.incomePending, 0))} />}{excludedGroupClients > 0 && <span className="contract-pending">parcial: {excludedGroupClients} clientes con coste en bloque Draxton excluidos del margen</span>}</td><td className="n">{(monthlyKnown || rows.some(r => r.hasRed)) && <ContractPercent value={!monthlyKnown && rows.some(r => r.group) || subtotal.income === 0 ? null : subtotalPresentation.marginPct} />}</td></tr>}</tbody></ContractTable>
    <div className="pager"><span>Página {pg + 1} de {pages} · {rows.length.toLocaleString('es-ES')} clientes</span><span className="row"><button className="btn" type="button" disabled={pg === 0} onClick={() => setPage(pg - 1)}>Anterior</button><button className="btn" type="button" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Siguiente</button></span></div></div></section>;
}

/* ───────────── Mes a mes ───────────── */
function Meses({ report, mode, months, mi }: { report: Report; mode: Mode; months: string[]; mi: number }) {
  const period = report.period;
  const names = Array.from(new Set([...array(report.products).map(p => String(p.product)), ...array(report.monthly).flatMap(m => array(m.products).map(p => String(p.product)))]));
  const rows: HeatRow[] = names.map(n => ({ name: n, cells: months.map(m => { if (m > period) return { m: null, est: false }; const x = productMonthMargin(report, n, m, mode); return { m: f100(x.value), est: x.estimated }; }) })).filter(r => r.cells.some(c => c.m != null));
  const total = months.map(m => { if (m > period) return null; const t = totalsOf(monthProducts(report, m), mode); const native = mode === 'real' && report.meetingProjection ? array(report.monthly).find(row => row.month === m)?.consolidated : null; return native ? f100(numeric(native.marginPct)) : t.hasData ? f100(t.marginPct) : null; });
  return <section className="view"><div className="panel"><h2>Margen % por producto y mes</h2><p className="help">Rojo: pierde dinero. Ámbar: margen bajo. Verde: sano. El punto • indica coste estimado. Los meses posteriores al seleccionado aún no tienen datos.</p>
    {committeeOf(report, mode) && <p className="help">Desglose anterior/proveedor, antes de Draxton (grupo) y de la bolsa de personal; no compara el margen consolidado del titular.</p>}
    <div className="tablewrap"><Heat rows={rows} total={total} cur={mi} months={MESES.map(cap)} /></div></div></section>;
}

/* ───────────── Alertas ───────────── */
function Alertas({ report, groups, focusType, mutate, busy, readOnly, showClients }: { report: Report; groups: AlertGroup[]; focusType: string | null; mutate: Mutate; busy: boolean; readOnly: boolean; showClients: (p: { flag?: string }) => void }) {
  const [open, setOpen] = useState<string | null>(focusType); const resolved = array(report.resolvedExceptions);
  useEffect(() => setOpen(focusType), [focusType]);
  return <section className="view"><div className="panel"><h2>Alertas</h2><p className="help">{readOnly ? 'Consulta de alertas guardadas. En modo solo lectura no se resuelven ni se reabren.' : 'Agrupadas por tipo. Las ventas y costes sin casar se retiran automáticamente al resolverse en la fuente; las demás alertas permiten revisión manual.'}</p>
    <UnmatchedSalesCosts report={report} />
    <div className="alerts">{groups.map(g => <Fragment key={g.type}>
      <AlertRow g={g} open={open === g.type} label={g.type === 'MARGEN_NEGATIVO' ? 'Ver clientes' : open === g.type ? 'Ocultar' : readOnly ? 'Ver alertas' : 'Ver y resolver'} onClick={() => g.type === 'MARGEN_NEGATIVO' ? showClients({ flag: 'neg' }) : setOpen(open === g.type ? null : g.type)} />
      {open === g.type && <div className="tablewrap"><FilterTable rows={g.items} pageSize={10} rowKey={a => String(a.key)} ariaLabel={g.title} searchText={a => `${a.title} ${a.contractCode ?? ''} ${a.product ?? ''}`} search="Buscar…"
        cols={[{ key: 'title', label: 'Qué pasa', render: a => <span style={{ whiteSpace: 'normal' }}>{String(a.title)}</span> }, { key: 'product', label: 'Producto', hideSm: true, render: a => String(a.product ?? a.suggestedProduct ?? '—') }, { key: 'amount', label: 'Importe', n: true, hideSm: true, value: a => numeric(a.amount), render: a => a.amount == null ? '—' : eur(numeric(a.amount), 2) },
          ...(!readOnly ? [{ key: 'act', label: '', noSort: true, render: (a: Row) => <div className="legacy" style={{ minWidth: 150 }}><AlertAction alert={a} report={report} mutate={mutate} busy={busy} /></div> }] : [])]} /></div>}
    </Fragment>)}{!groups.length && <div className="empty">Sin otras alertas en el mes seleccionado.</div>}</div></div>
    {!!resolved.length && <details className="how"><summary>Ya resueltas ({resolved.length}){!readOnly && ' · se pueden reabrir'}</summary><div style={{ marginTop: 8 }}>
      <FilterTable rows={resolved} pageSize={10} rowKey={r => String(r.key ?? r.id)} ariaLabel="Alertas resueltas" cols={[{ key: 'title', label: 'Alerta', render: r => <span style={{ whiteSpace: 'normal' }}>{String(r.title)}</span> }, { key: 'createdAt', label: 'Fecha', hideSm: true, render: r => r.createdAt ? new Date(r.createdAt).toLocaleDateString('es-ES') : '—' },
        ...(!readOnly ? [{ key: 'act', label: '', noSort: true, render: (r: Row) => <button type="button" className="btn small" disabled={busy} onClick={() => void mutate('exceptions', { exceptionKey: String(r.key), action: 'REABRIR' }, 'Alerta reabierta. Queda constancia del cambio y no se borra nada.')}>Reabrir</button> }] : [])]} /></div></details>}
  </section>;
}

/* ───────────── Comparar con Excel ───────────── */
function Excel({ report, mode }: { report: Report; mode: Mode }) {
  const rows = compareRows(report, mode); const ym = monthLabel(report.period).split(' ')[0].toLowerCase();
  const why = (r: (typeof rows)[number]) => {
    if (r.missing) return 'El producto no aparece en el panel este mes.';
    if (r.estimated) return 'Faltan facturas del proveedor: el coste del panel es estimado.';
    const di = r.xIncome && r.pIncome != null ? Math.abs(r.pIncome - r.xIncome) / Math.abs(r.xIncome) : 0; const dc = r.xCost && r.pCost != null ? Math.abs(r.pCost - r.xCost) / Math.abs(r.xCost) : 0;
    const out: string[] = []; if (di > 0.1) out.push('El Excel usa la cuota contratada; el panel, lo facturado en el mes.'); if (dc > 0.1) out.push('El Excel usa el coste medio de enero a octubre; el panel, el del mes.'); return out.join(' ');
  };
  return <section className="view"><div className="panel"><h2>Comparar con el Excel de noviembre</h2><p className="help">El Excel (versión 4) usa la cuota contratada y el coste medio de enero a octubre. El panel usa lo facturado en el mes. Las diferencias grandes tienen explicación en la columna «Por qué».</p>
    <div className="tablewrap"><table><thead><tr><th>Producto</th><th className="n">Excel · ingreso</th><th className="n">Excel · margen</th><th className="n">Panel {ym} · ingreso</th><th className="n">Panel {ym} · margen</th><th className="n">Diferencia de margen</th><th>Por qué</th></tr></thead><tbody>
      {rows.map(r => { const xm = r.xIncome != null ? r.xIncome - (r.xCost ?? 0) : null; const pm = r.pIncome != null && r.pCost != null ? r.pIncome - r.pCost : null; const d = xm != null && pm != null ? pm - xm : null;
        return <tr key={r.key}><td>{r.product}</td><td className="n">{eur(r.xIncome)}</td><td className="n"><Chip m={f100(r.xPct)} /></td><td className="n">{eur(r.pIncome)}</td><td className="n"><Chip m={f100(r.pPct)} />{r.estimated && <Dot />}</td><td className="n">{d == null ? '—' : <span className={d >= 0 ? 'up' : 'down'}>{d >= 0 ? '+' : ''}{eur(d)}</span>}</td><td className="small muted" style={{ minWidth: 300 }}>{why(r)}</td></tr>; })}
      {!rows.length && <tr><td colSpan={7} className="empty">No hay datos del Excel cargados.</td></tr>}</tbody></table></div></div>
    <details className="how"><summary>Contratado frente a real (Draxton y otros)</summary><div className="legacy" style={{ marginTop: 8 }}><Comparison report={report} /></div></details></section>;
}
