'use client';
import { useEffect, useRef, useState } from 'react';
import type { InstallationMargins } from '@/lib/rentabilidad/instalaciones-estimacion';
const groups=['INSTALACIONES_DRAXTON','INSTALACIONES_RESTO'] as const;
type Config={effectiveFrom:string;installationMargins:InstallationMargins;provenance:string};
type Version=Config & {version:number;actorId:number;createdAt:string};
type Data={month:string;currentConfig:Config;authorizedProposal:Config;headVersion:number;history:Version[]};
const url='/api/admin/rentabilidad/imputaciones/instalaciones';
const money=(n:number|null|undefined)=>n==null?'Pendiente':n.toLocaleString('es-ES',{style:'currency',currency:'EUR'});
export default function ReglasInstalaciones({month,onSaved}:{month:string;onSaved?:()=>void}) {
  const [data,setData]=useState<Data|null>(null),[draft,setDraft]=useState<Config|null>(null),[simulation,setSimulation]=useState<any>(null),[token,setToken]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const serial=useRef(0);
  useEffect(()=>{const n=++serial.current;setData(null);setDraft(null);setSimulation(null);setToken('');setBusy(false);setError('');setMessage('');
    void fetch(`${url}?${new URLSearchParams({month})}`,{credentials:'same-origin',cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Reglas de instalaciones disponibles sólo para el owner activo en este entorno, sin Actuar como.');const d=await r.json();if(n===serial.current){setData(d);setDraft({effectiveFrom:d.currentConfig.effectiveFrom,installationMargins:d.currentConfig.installationMargins,provenance:d.currentConfig.provenance});}}).catch(e=>{if(n===serial.current)setError(e.message);});
    return()=>{serial.current++;};
  },[month]);
  function change(c:Config) {setDraft(c);setToken('');setSimulation(null);setError('');setMessage('');}
  async function action(save:boolean) {
    if(!draft||!data||busy||save&&!token)return;const n=serial.current;setBusy(true);setError('');
    try {const r=await fetch(url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:save?'GUARDAR':'SIMULAR',month,config:draft,headVersion:data.headVersion,...(save?{simulationToken:token,confirmation:'GUARDAR_ESTIMACION_INSTALACIONES'}:{})})});if(n!==serial.current)return;
      if(!r.ok){setToken('');setSimulation(null);if([401,403,404].includes(r.status)){setData(null);setDraft(null);}throw Error(r.status===409?'Fuentes o versión cambiaron: recarga y simula de nuevo. No se reintenta.':'Operación no confirmada. No hay activación automática; consulta historial antes de repetir.');}
      const x=await r.json();if(n!==serial.current)return;
      if(save){setToken('');setMessage(`Versión ${x.version} guardada con vigencia ${draft.effectiveFrom}. La caché anterior queda invalidada. Recarga el informe; el historial analítico no se republica.`);onSaved?.();const fresh=await fetch(`${url}?${new URLSearchParams({month})}`,{credentials:'same-origin',cache:'no-store'});if(fresh.ok){const d=await fresh.json();if(n===serial.current)setData(d);}}
      else {setSimulation(x.simulation);setToken(x.simulationToken);}
    } catch(e){if(n===serial.current)setError((e as Error).message);} finally {if(n===serial.current)setBusy(false);}
  }
  return <div className="panel" aria-label="Reglas de instalaciones"><h2>Instalaciones · margen estimado</h2><p>Owner Víctor · vigencia e historial independientes de Personal. Sin versión guardada: pendiente, nunca 0 % ni 8 % implícitos. Sólo se activa tras Simular y Guardar.</p>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    {draft&&<><label>Vigencia instalaciones<input aria-label="Vigencia instalaciones" className="f" type="month" value={draft.effectiveFrom} disabled={busy} onChange={e=>change({...draft,effectiveFrom:e.target.value})}/></label>
      {groups.map(g=><label key={g} style={{display:'block',marginTop:12}}>{g==='INSTALACIONES_DRAXTON'?'Instalaciones Draxton':'Instalaciones resto'} · margen (%)<input className="f" aria-label={`Margen ${g}`} type="number" min="0" max="100" step="0.01" placeholder="Pendiente" value={draft.installationMargins[g]??''} disabled={busy} onChange={e=>change({...draft,installationMargins:{...draft.installationMargins,[g]:e.target.value===''?null:Number(e.target.value)}})}/></label>)}
      <label style={{display:'block'}}>Evidencia / autorización<input className="f" aria-label="Autorización instalaciones" value={draft.provenance} disabled={busy} onChange={e=>change({...draft,provenance:e.target.value})}/></label>
      <p>Coste = (1 − margen) × BASE pendiente de cubrir de la venta. Las compras manuales sólo sustituyen la parte de venta acreditada; nunca se infiere cobertura dividiendo compra/ingreso. Material completo no acredita coste completo del trabajo.</p>
      <div className="row" style={{gap:10,flexWrap:'wrap'}}><button className="btn" disabled={busy||!data} onClick={()=>data&&change({...data.authorizedProposal})}>Cargar propuesta autorizada 8 % · enero 2026 (sin guardar)</button><button className="btn primary" disabled={busy} onClick={()=>void action(false)}>Simular instalaciones</button><button className="btn" disabled={busy||!token} onClick={()=>void action(true)}>Guardar versión de instalaciones simulada</button></div>
    </>}
    {simulation&&<div aria-live="polite"><h3>Simulación · antes de guardar</h3><p>Instalaciones: ingreso {money(simulation.installation.income)} · coste elegible {money(simulation.installation.cost)} · margen {money(simulation.installation.margin)} · excluido {money(simulation.installation.excludedMarginIncome)}</p><p>{simulation.installation.costLabel}</p><p>Margen consolidado {money(simulation.consolidated.margin)} · después de personal {money(simulation.consolidated.afterPersonal)}</p>{simulation.installation.installationSubgroups?.map((g:any)=><p key={g.id}>{g.label}: {g.costLabel} · coste {money(g.cost)} · margen {money(g.margin)} · excluido {money(g.excludedMarginIncome)}</p>)}</div>}
    <h3>Historial de instalaciones</h3>{data?.history.length?data.history.map(v=><p key={v.version}>v{v.version} · desde {v.effectiveFrom} · usuario {v.actorId} · {new Date(v.createdAt).toLocaleString('es-ES')} · Draxton {v.installationMargins.INSTALACIONES_DRAXTON??'pendiente'} % · resto {v.installationMargins.INSTALACIONES_RESTO??'pendiente'} % · {v.provenance}</p>):<p>Sin versión guardada. La autorización 06/12 01:58 es propuesta explícita, no una escritura ya realizada.</p>}
  </div>;
}
