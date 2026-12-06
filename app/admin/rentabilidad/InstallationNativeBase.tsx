'use client';
import { useEffect, useRef, useState } from 'react';
const url='/api/admin/rentabilidad/instalaciones-base';
export default function InstallationNativeBase({month,onSaved}:{month:string;onSaved?:()=>void}){
  const [data,setData]=useState<any>(null),[id,setId]=useState(''),[base,setBase]=useState(''),[evidence,setEvidence]=useState(''),[reason,setReason]=useState(''),[token,setToken]=useState(''),[simulation,setSimulation]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const generation=useRef(0);
  async function load(){const r=await fetch(`${url}?${new URLSearchParams({month})}`,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Cobertura BASE no disponible para esta sesión.');return r.json();}
  useEffect(()=>{const n=++generation.current;setData(null);setId('');setBase('');setEvidence('');setReason('');setToken('');setSimulation(null);setBusy(false);setError('');setMessage('');void load().then(d=>{if(n===generation.current)setData(d);}).catch(e=>{if(n===generation.current)setError(e.message);});return()=>{generation.current++;};},[month]);
  const row=data?.candidates?.find((r:any)=>r.saleId===id);
  function invalidate(){setToken('');setSimulation(null);setMessage('');setError('');}
  function choose(value:string){setId(value);const r=data.candidates.find((r:any)=>r.saleId===value);setBase(r?.current?.coverage?String(r.current.coverage.coveredBaseCents/100):'');setEvidence(r?.current?.coverage?.evidence??'');setReason('');invalidate();}
  async function action(save:boolean){
    if(!row||busy||save&&!token)return;
    const n=generation.current;setBusy(true);setError('');
    try{
      const text=base.trim().replace(',','.');if(text&&!/^\d+(?:\.\d{1,2})?$/.test(text))throw Error('BASE debe ser un importe positivo con dos decimales como máximo.');
      const [whole,fraction='']=text.split('.');const cents=text?Number(BigInt(whole)*BigInt(100)+BigInt(fraction.padEnd(2,'0'))):null;
      if(cents!==null&&(!Number.isSafeInteger(cents)||cents<=0))throw Error('BASE no válida.');
      const body={action:save?'GUARDAR':'SIMULAR',month,saleId:id,coverage:cents===null?null:{coveredBaseCents:cents,evidence,scope:'ALL_COSTS_OF_SALE_SLICE'},reason,expectedVersion:row.current?.version??0,expectedHash:row.current?.hash??null,...(save?{simulationToken:token,confirmation:'GUARDAR_BASE_INSTALACIONES'}:{})};
      const r=await fetch(url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const x=await r.json();if(n!==generation.current)return;
      if(!r.ok){invalidate();if([401,403,404].includes(r.status)){setData(null);setId('');}throw Error(r.status===409?'Fuentes o versión cambiaron. Recarga y simula de nuevo; no se reintenta.':'No se confirmó la operación. Consulta el historial antes de repetir.');}
      if(save){setToken('');setSimulation(null);setMessage(`Versión BASE ${x.version} guardada. No se modificó ningún vínculo ni compra.`);const fresh=await load();if(n!==generation.current)return;setData(fresh);onSaved?.();}else{setToken(x.simulationToken);setSimulation(x.simulation);}
    }catch(e){if(n===generation.current)setError((e as Error).message);}finally{if(n===generation.current)setBusy(false);}
  }
  return <section aria-label="Cobertura BASE nativa" className="panel"><h2>Instalaciones · sustitución manual BASE</h2><p>Exclusivamente costes de compras ya vinculados nativamente y validados. No crea ni reasigna vínculos, no importa líneas ISP ni ejecuta matcher. Sin vínculo o con grafo/identidad pendiente no se puede acreditar coste.</p>
    {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    <label>Venta del mes<select aria-label="Venta BASE nativa" className="f" value={id} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">Selecciona instalación</option>{data?.candidates?.map((r:any)=><option key={r.saleId} value={r.saleId}>{r.number} · {r.eligible?'coste documental disponible':'pendiente'}</option>)}</select></label>
    {row&&<><p>BASE venta: {row.income??'Pendiente'} €. Coste nativo validado: {row.costCents===null?'Pendiente':`${(row.costCents/100).toFixed(2)} €`}. Este coste no define la cobertura de venta.</p>
      <label>BASE de venta cubierta sin IVA<input aria-label="BASE venta cubierta nativa" className="f" inputMode="decimal" value={base} disabled={busy||!row.eligible} onChange={e=>{setBase(e.target.value);invalidate();}}/></label>
      <label>Evidencia de TODOS los costes de esta parte<textarea aria-label="Evidencia BASE nativa" className="f" maxLength={2000} value={evidence} disabled={busy} onChange={e=>{setEvidence(e.target.value);invalidate();}}/></label>
      <label>Motivo obligatorio<textarea aria-label="Motivo BASE nativa" className="f" maxLength={2000} value={reason} disabled={busy} onChange={e=>{setReason(e.target.value);invalidate();}}/></label>
      <p>Coste = coste documental manual + redondeo HALF_UP por factura de (BASE − BASE cubierta) × coste estimado vigente. Acredita todos los costes de la parte cubierta, no sólo material. Vaciar BASE retira la acreditación conservando historial; los vínculos antiguos quedan pendientes, no se convierten en coste cero.</p>
      <button className="btn" disabled={busy} onClick={()=>void action(false)}>Simular cobertura BASE</button><button className="btn" disabled={busy||!token} onClick={()=>void action(true)}>Guardar cobertura BASE simulada</button>
      {simulation&&<p aria-live="polite">Antes de guardar: coste {simulation.cost??'Pendiente'} € · margen {simulation.margin??'Pendiente'} € · {simulation.costLabel}</p>}
      <h3>Historial BASE · se conserva al retirar cobertura</h3>{data.history?.filter((h:any)=>h.saleId===id).map((h:any)=><p key={h.version}>v{h.version} · usuario {h.actorId} · {h.createdAt} · {h.coverage?`${h.coverage.coveredBaseCents/100} € cubiertos · ${h.coverage.evidence}`:'Acreditación retirada'} · {h.reason}</p>)}{data.hasMoreHistory&&<p>Historial limitado a 500 versiones recientes; las anteriores se conservan en el ledger.</p>}<h3>Última versión BASE</h3>{row.current?<p>v{row.current.version} · usuario {row.current.actorId} · {row.current.createdAt} · {row.current.reason} · {row.current.coverage?.evidence??'Acreditación retirada'}</p>:<p>Sin acreditación guardada. No se infiere cobertura de material completo.</p>}
    </>}
  </section>;
}
