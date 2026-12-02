'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DraxtonPlazasDTO, DraxtonSlotInput, Metric } from '@/lib/rentabilidad/draxton-plazas';

type Props = {contractId?: string; initialMonth?: string; compact?: boolean};
type Simulation = {simulationToken:string; simulation:DraxtonPlazasDTO; slot:DraxtonSlotInput & {id:string}};
const euro = (n:number|null) => n===null ? 'Pendiente de fuente' : new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(n/100);
const inputClass='w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none';
function Metrics({title,value}:{title:string;value:Metric}) {
  return <div className="rounded-lg border border-gray-200 bg-white p-3"><p className="text-xs font-semibold uppercase text-gray-600">{title}</p><dl className="mt-2 space-y-1 text-sm"><div className="flex justify-between gap-3"><dt>Ingreso firmado</dt><dd>{euro(value.incomeCents)}</dd></div><div className="flex justify-between gap-3"><dt>Coste mensual</dt><dd>{euro(value.costCents)}</dd></div><div className="flex justify-between gap-3 font-semibold"><dt>Margen</dt><dd>{euro(value.marginCents)}{value.marginPct!==null && ` · ${value.marginPct.toFixed(1)}%`}</dd></div></dl></div>;
}
const initialSlot=(contractId:string,month:string,cost:number|null):DraxtonSlotInput => ({contractId,level:'N1',dedication:100,monthlyCostCents:cost,effectiveFrom:month,status:'PENDING'});
const errorMessage=(data:any) => ({
  PLAZAS_SCHEMA_REQUIRED:'La tabla de staging aún no admite plazas pendientes. No se ha guardado nada; requiere preparación por el servicio nativo.',
  PLAZAS_SOURCE_CHANGED_SIMULATE_AGAIN:'Han cambiado las fuentes o la plantilla. Vuelve a simular antes de guardar.',
  PLAZAS_SIMULATION_INVALID_OR_EXPIRED:'La simulación ha caducado o no es válida. Vuelve a simular.',
} as Record<string,string>)[data?.code] ?? data?.error ?? 'No se pudo completar la operación.';

/** SA-only API; a denied response clears all financial DTOs before showing a neutral message. */
export default function PlazasPendientes({contractId,initialMonth,compact=false}:Props) {
  const [fullStaff,setFullStaff]=useState(false);
  const [month,setMonth]=useState(initialMonth ?? new Date().toISOString().slice(0,7));
  const [data,setData]=useState<DraxtonPlazasDTO|null>(null);
  const [denied,setDenied]=useState(false), [loading,setLoading]=useState(true), [error,setError]=useState('');
  const [slot,setSlot]=useState<DraxtonSlotInput|null>(null), [costText,setCostText]=useState('');
  const [simulation,setSimulation]=useState<Simulation|null>(null), [busy,setBusy]=useState(false), [confirmation,setConfirmation]=useState(false), [notice,setNotice]=useState('');
  const sequence=useRef(0), actionGeneration=useRef(0);
  const load=useCallback(async (signal?:AbortSignal) => {
    const seq=++sequence.current;setLoading(true);
    try {
      const response=await fetch(`/api/admin/rentabilidad/plazas?month=${encodeURIComponent(month)}`,{cache:'no-store',signal});
      if (signal?.aborted || seq!==sequence.current) return;
      if ([401,403,404].includes(response.status)) {setData(null);setSimulation(null);setSlot(null);setCostText('');setDenied(true);setError('');return;}
      const result=await response.json();
      if (signal?.aborted || seq!==sequence.current) return;
      if (!response.ok) {setData(null);setError(errorMessage(result));return;}
      setData(result);setDenied(false);setError('');
    } catch (e) {if (!signal?.aborted && seq===sequence.current) {setData(null);setError('No se pudo consultar el plan de staging. No se han realizado cambios.');}}
    finally {if (!signal?.aborted && seq===sequence.current) setLoading(false);}
  },[month]);
  useEffect(() => {
    actionGeneration.current++;
    const controller=new AbortController();setData(null);setSimulation(null);setSlot(null);setNotice('');setConfirmation(false);setBusy(false);
    void load(controller.signal);
    // Visible-page refresh only, paused after denial: no retry loops against unauthorised API.
    return () => {controller.abort();actionGeneration.current++;};
  },[load]);
  useEffect(() => {
    if (denied) return;
    const refresh=() => {if (!document.hidden && !busy && !slot) void load();};
    window.addEventListener('focus',refresh);
    return () => window.removeEventListener('focus',refresh);
  },[denied,busy,slot,load]);
  function edit(next:DraxtonSlotInput) {setSlot(next);setCostText(next.monthlyCostCents===null ? '' : (next.monthlyCostCents/100).toFixed(2));setSimulation(null);setConfirmation(false);setNotice('');setError('');}
  function change(next:Partial<DraxtonSlotInput>) {setSlot(old=>old ? {...old,...next} : old);setSimulation(null);setConfirmation(false);setNotice('');}
  async function execute(action:'SIMULAR'|'GUARDAR') {
    if (!slot || busy) return;
    if (costText!=='' && !/^\d+(?:[.,]\d{1,2})?$/.test(costText)) {setError('El coste debe tener como máximo dos decimales.');return;}
    const rate=costText==='' ? null : Math.round(Number(costText.replace(',','.'))*100);
    const requestSlot={...slot,monthlyCostCents:rate};
    const seq=actionGeneration.current;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/admin/rentabilidad/plazas',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,month,slot:requestSlot,...(action==='GUARDAR' ? {simulationToken:simulation?.simulationToken,confirmation:'GUARDAR_PLAZA'} : {})})});
      if (seq!==actionGeneration.current) return;
      if ([401,403,404].includes(response.status)) {setData(null);setSimulation(null);setSlot(null);setCostText('');setDenied(true);return;}
      const result=await response.json();if (seq!==actionGeneration.current) return;if (!response.ok) {setError(errorMessage(result));if (action==='GUARDAR') {setSimulation(null);setConfirmation(false);}return;}
      if (action==='SIMULAR') {setSimulation(result);setConfirmation(false);setNotice('Simulación calculada. Aún no se ha guardado ni asignado ninguna persona.');}
      else {setSimulation(null);setSlot(null);setConfirmation(false);setNotice(result.idempotent ? 'La plaza ya estaba guardada: no se ha duplicado.' : 'Plaza pendiente guardada en staging. No se ha contratado ni asignado ninguna persona.');await load();window.dispatchEvent(new Event('draxton-plazas-updated'));}
    } catch {if (seq===actionGeneration.current) setError('Fallo de conexión. Consulta el plan antes de reintentar; el guardado conserva la idempotencia.');}
    finally {if (seq===actionGeneration.current) setBusy(false);}
  }
  if (denied) return <section className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600" aria-label="Plazas pendientes">Plazas pendientes y previsión de plantilla: disponibles únicamente para superadmin en staging, fuera de «Actuar como».</section>;
  const contracts=(data?.contracts ?? []).filter(c=>!contractId || c.contractId===contractId);
  const previewContract=simulation?.simulation.contracts.find(c=>c.contractId===slot?.contractId);
  return <section className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4" aria-label="Plazas pendientes">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-gray-900">Plazas pendientes · plantilla completa</h3><p className="mt-1 max-w-3xl text-xs text-gray-600">Plan de puestos sin persona asignada. Solo previsión ESTIMADA: no modifica facturación, coste real, contratos ni asignaciones actuales.</p></div><label className="text-xs font-medium text-gray-600">Mes de previsión<input aria-label="Mes de previsión de plazas" type="month" min="2000-01" max="2099-12" value={month} onChange={e=>{if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(e.target.value)) setMonth(e.target.value);}} className={`${inputClass} mt-1`} /></label></div>
    {loading && !data && <p className="text-sm text-gray-500" aria-live="polite">Consultando fuentes de staging…</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="text-sm text-indigo-700">{notice}</p>}
    {data && <>
      <div className="inline-flex flex-wrap gap-1 rounded-lg border border-indigo-200 bg-white p-1" role="group" aria-label="Vista de margen de contratos"><button type="button" aria-pressed={!fullStaff} onClick={()=>setFullStaff(false)} className={`rounded-md px-3 py-2 text-xs font-medium ${!fullStaff ? 'bg-indigo-600 text-white' : 'text-gray-600'}`}>Margen actual</button><button type="button" aria-pressed={fullStaff} onClick={()=>setFullStaff(true)} className={`rounded-md px-3 py-2 text-xs font-medium ${fullStaff ? 'bg-indigo-600 text-white' : 'text-gray-600'}`}>Margen con plantilla completa</button></div>
      {!contractId && !compact && <Metrics title={fullStaff ? "Grupo · con plantilla completa (ESTIMADO)" : "Grupo · situación actual del módulo (proyección)"} value={fullStaff ? data.group.fullStaff : data.group.current}/>}
      <p className="text-xs text-gray-600">N1 al 100%: {data.defaultN1.monthlyCostCents===null ? 'Pendiente; no hay fuente N1 inequívoca y coste válido en el contrato Gonzalo. La plaza se puede guardar sin coste; el forecast seguirá pendiente hasta la valoración manual SA.' : `${euro(data.defaultN1.monthlyCostCents)} · ${data.defaultN1.state}`}. <span className="block mt-1">El coste es tarifa del puesto al 100%; coste aplicado = tarifa × dedicación / 100. Nunca es una nómina individual.</span></p>
      {contracts.length===0 && <p className="text-sm text-gray-500">No hay contrato activo en el mes seleccionado.</p>}
      {contracts.map(c=><article key={c.contractId} className="space-y-3 rounded-lg border border-gray-200 bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="text-sm font-semibold text-gray-900">{c.code} · {c.title}</h4><p className="text-xs text-gray-500">{c.vacancies.length} plaza(s) pendiente(s) · coste adicional previsto: {euro(c.pendingCostCents)}</p></div><button type="button" onClick={()=>edit(initialSlot(c.contractId,month,data.defaultN1.monthlyCostCents))} disabled={busy} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">Añadir plaza pendiente</button></div>
        <Metrics title={fullStaff ? "Con plantilla completa · ESTIMADO" : "Actual del módulo (base contractual/proyección)"} value={fullStaff ? c.fullStaff : c.current}/>
        {c.vacancies.map(v=><div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 p-3 text-xs"><span>Técnico {v.level} · {v.dedication}% · PENDIENTE · desde {v.effectiveFrom}<span className="block mt-1 text-gray-500">Tarifa al 100% {euro(v.monthlyCostCents)} · aplicado {euro(v.appliedMonthlyCostCents)} · sin persona asignada</span></span><button type="button" onClick={()=>edit({id:v.id,contractId:v.contractId,level:v.level,dedication:v.dedication,monthlyCostCents:v.monthlyCostCents,status:'PENDING',effectiveFrom:month})} disabled={busy} className="rounded border border-gray-300 px-3 py-1 text-indigo-700">Editar previsión</button></div>)}
        <details className="text-xs text-gray-500"><summary className="cursor-pointer">Fuentes y límites</summary>{c.notes.map(n=><p className="mt-2" key={n}>{n}</p>)}<p className="mt-2 break-words">{c.current.sourceBasis}</p></details>
      </article>)}
    </>}
    {slot && <div className="space-y-3 rounded-xl border border-indigo-300 bg-white p-4" aria-label="Editor de plaza pendiente"><h4 className="font-semibold text-gray-900">{slot.id ? 'Editar previsión de plaza' : 'Nueva plaza pendiente'} · Técnico sin asignar</h4><fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-xs text-gray-600">Nivel<select value={slot.level} onChange={e=>{change({level:e.target.value as DraxtonSlotInput['level'],monthlyCostCents:null});setCostText('');}} className={`${inputClass} mt-1`}><option>N1</option><option>N2</option><option>N3</option></select></label>
      <label className="text-xs text-gray-600">Dedicación (%)<input type="number" min="0.01" max="100" step="0.01" value={slot.dedication} onChange={e=>change({dedication:Number(e.target.value)})} className={`${inputClass} mt-1`}/></label>
      <label className="text-xs text-gray-600">Coste mensual previsto al 100% (€)<input inputMode="decimal" placeholder="Coste manual SA" value={costText} onChange={e=>{setCostText(e.target.value);setSimulation(null);setConfirmation(false);}} className={`${inputClass} mt-1`}/></label>
      <label className="text-xs text-gray-600">Vigente desde<input type="month" min="2000-01" max="2099-12" value={slot.effectiveFrom} onChange={e=>change({effectiveFrom:e.target.value})} className={`${inputClass} mt-1`}/></label>
    </fieldset><p className="text-xs text-gray-500">Estado PENDIENTE. No hay nombre, empleado, alta ni acción «cubrir». Un coste vacío se conserva desconocido, no cero. N2/N3 no usan multiplicadores salariales.</p>
      {simulation && <div className="space-y-3 rounded-lg bg-indigo-50 p-3"><p className="text-xs font-semibold">SIMULACIÓN — no guardada</p>{previewContract && <Metrics title="Contrato con plantilla completa simulada" value={previewContract.fullStaff}/>}<Metrics title="Grupo con plantilla completa simulada" value={simulation.simulation.group.fullStaff}/><label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmation} onChange={e=>setConfirmation(e.target.checked)}/><span>Confirmo guardar únicamente esta plaza PENDIENTE en staging; no asigna persona ni cambia costes reales.</span></label></div>}
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>void execute('SIMULAR')} className="rounded-lg border border-indigo-600 px-4 py-2 text-sm font-medium text-indigo-700 disabled:opacity-50">{busy ? 'Procesando…' : 'SIMULAR'}</button><button type="button" disabled={busy || !simulation || !confirmation} onClick={()=>void execute('GUARDAR')} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">GUARDAR PLAZA</button><button type="button" disabled={busy} onClick={()=>{setSlot(null);setSimulation(null);setConfirmation(false);}} className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600">Cancelar</button></div>
    </div>}
  </section>;
}
