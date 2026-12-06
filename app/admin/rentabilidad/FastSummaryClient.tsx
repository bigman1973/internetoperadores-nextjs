'use client';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { IoShell, Note, TopBar, eur, pct, monthLabel } from '@/components/io-ui/kit';
import type { FastSummary, FastMaterial } from '@/lib/rentabilidad/fast-summary';
import type { CostReview } from '@/lib/rentabilidad/cost-review';
import CostReviewPanel, { CostReviewLink } from './CostReviewPanel';
const LegacyClient = dynamic(() => import('./RentabilidadClient'), { loading: () => <p>Cargando vistas de detalle…</p> });
const labels: Record<string, string> = { IO_TELECOM: 'IO telecom', DRAXTON_RECURRENTE: 'Draxton recurrente', INSTALACIONES_PROYECTOS: 'Instalaciones y proyectos', IT_EXTERNO: 'IT fuera de Draxton', MAYORISTA: 'MAYORISTA', SIN_CLASIFICAR: 'Sin clasificar', TOTAL: 'Total · incluye residual', PUENTE_CONCILIACION: 'Puente de conciliación', INSTALACIONES_DRAXTON: 'Instalaciones Draxton', INSTALACIONES_RESTO: 'Instalaciones resto de clientes' };
const columns = [['income','Ingreso'],['weightPct','Peso %'],['weightInBlockPct','Peso dentro del bloque %'],['cost','Coste'],['knownCost','Coste conocido'],['estimatedCost','Estimado · no real'],['marginIncome','Ingreso usado en margen'],['excludedMarginIncome','Ingreso excluido del margen'],['margin','Margen antes de personal'],['marginPct','Margen %'],['personal','Personal agregado'],['afterPersonal','Después de personal'],['afterPersonalMarginPct','Después de personal %']] as const;
const format = (v: unknown, field = '') => typeof v !== 'number' || !Number.isFinite(v) ? 'pendiente' : /Pct$/.test(field) ? pct(v) : eur(v, 2);
function status(row: FastSummary['selected']['total']) {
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
    <p>Conocido {format(value.knownMaterial)} · coste completo {format(value.fullMaterialCost)} · margen tras material sin personal {format(value.marginAfterMaterial)} · cobertura {format(value.coverage,'weightPct')}</p>
    <p>{value.pendingCount} pendientes · {value.completeCount} completos · {value.outsidePilotDocumentCount} documentos fuera del piloto · {value.blockDocumentCount} documentos del bloque. {value.materialComplete ? 'Material acreditado en este ámbito.' : 'Material incompleto: no es margen de empresa.'}</p>
  </div>;
}
export function FastSummaryTables({ summary }: { summary: FastSummary }) {
  return <>{([['Mes seleccionado',summary.selected,summary.selectedMaterial],[`Acumulado enero–${summary.ytd.closedThrough ?? summary.period}`,summary.ytd,summary.ytdMaterial]] as const).map(([title,period,material]) =>
    <section className="panel" key={title}><h2>{title}</h2>{period.periodState && <p role="status"><strong>{period.periodState.state}</strong> · {period.periodState.reason} · corte {period.periodState.asOf}</p>}<div className="tablewrap"><table aria-label={title}><thead><tr><th>Bloque</th>{columns.map(([key,label])=><th key={key} className="n">{label}</th>)}<th>Estado</th></tr></thead><tbody>
      {[...period.blocks,period.unclassified,period.total,...(period.bridge?[period.bridge]:[])].flatMap(row => [row,...(row.installationSubgroups ?? [])]).map(row => <tr key={row.id}><th>{labels[row.id]}</th>{columns.map(([key])=><td className="n" key={key}>{format(row[key],key)}{key==='personal'&&row.personalEstimated&&<div>Personal agregado ESTIMADO</div>}{key==='knownCost'&&row.costCoverageComplete===false&&<div>parcial · no es coste completo</div>}</td>)}<td>{status(row)}{row.costStatus&&<div>{row.costStatus==='MANUAL'?'MANUAL (Víctor)':row.costStatus}</div>}{row.excludedMarginBlocks?.map(b=><div key={b.id}>{labels[b.id]}: {format(b.income)} excluido del margen · coste pendiente</div>)}</td></tr>)}
    </tbody></table></div><Material value={material}/><p className="small">Conciliación fiscal: no acreditada. Solapamiento: {period.reconciliation.overlap==='VERIFIED_DISJOINT'?'disjunto verificado':'pendiente'}. Diferencia libro/analítica {format(period.reconciliation.ledgerToAnalyticalDifference)}. El ingreso con coste pendiente permanece visible y excluido del margen; null nunca significa cero.</p></section>)}</>;
}
/** The first SSR contains only this public DTO. No legacy fetch until an explicit view/action/hash. */
export default function FastSummaryClient({ initialSummary, costReview }: { initialSummary: FastSummary; costReview?: CostReview | null }) {
  const [legacyView,setLegacyView]=useState<any>('resumen');
  const [legacy,setLegacy]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const period=initialSummary.period;
  async function open(view:string) {
    if(busy)return; setBusy(true);setError('');
    try {
      const response=await fetch(`/api/admin/rentabilidad?${new URLSearchParams({month:period,mode:'real'})}`,{cache:'no-store',credentials:'same-origin'});
      const data=await response.json(); if(!response.ok)throw Error('No se pudo cargar el detalle. Comprueba el acceso y vuelve a intentarlo.');
      window.history.replaceState(null,'',`${window.location.pathname}${window.location.search}#${view}`);setLegacyView(view);setLegacy(data);
    } catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  useEffect(()=>{const hash=window.location.hash.slice(1);if(['productos','clientes','meses','alertas','excel','imputaciones','draxton','reglas','estado'].includes(hash))void open(hash);},[]);
  if(legacy)return <LegacyClient initialReport={legacy} initialView={legacyView} costReview={costReview}/>;
  return <IoShell><TopBar eyebrow="Rentabilidad · cinco bloques de negocio" controls={<><label>Mes <input type="month" defaultValue={period} min={`${period.slice(0,4)}-01`} max={`${period.slice(0,4)}-12`} onChange={e=>{if(/^20\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value))window.location.assign(`/admin/rentabilidad?${new URLSearchParams({month:e.target.value,mode:'real'})}`);}}/></label><a href={`/admin/rentabilidad?month=${period}&mode=contratado`}>Contratado</a><button type="button" disabled={busy} onClick={()=>void open('resumen')}>Acciones / Excel / Recalcular</button></>} tabs={<nav className="tabs" aria-label="Vistas"><b>Resumen</b>{[['productos','Por producto · contraste anterior'],['clientes','Por cliente'],['meses','Mes a mes'],['alertas','Alertas · cargar'],['excel','Comparar con Excel'],['imputaciones','Reglas de imputación'],['draxton','Draxton (grupo)'],['estado','Estado']].map(([view,label])=><button type="button" key={view} disabled={busy} onClick={()=>void open(view)}>{label}</button>)}{costReview&&<CostReviewLink />}</nav>}><h1>{monthLabel(period)}</h1><p>Foto v{initialSummary.snapshot.version} · preparada {initialSummary.preparedAt} · revisión vigente del grafo comprobada al cargar. Sólo agregados; documentos, fuentes de servicios, alertas e historial se cargan bajo demanda con permisos actuales.</p></TopBar><main className="wrap">{costReview&&<CostReviewPanel review={costReview}/ >}{busy&&<Note>Cargando informe completo…</Note>}{error&&<Note tone="bad">{error}</Note>}<Note>Partición provisional. El margen usa sólo el ingreso con coste acreditado; conserva ingresos pendientes, pesos con signo, subgrupos y bolsa de personal estimada. No es cierre fiscal ni beneficio definitivo.</Note><FastSummaryTables summary={initialSummary}/><button type="button" disabled={busy} onClick={()=>void open('resumen')}>Documentos / material / fuentes de servicios / resumen anterior</button></main></IoShell>;
}
