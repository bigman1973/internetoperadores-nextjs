'use client';
import { eur } from '@/components/io-ui/kit';
type Props={month:string;income:number|null;contribution:number|null;personalCents:string|null;afterPersonalCents:string|null;personalState?:string;basis?:'CONSOLIDATED'};
const knownCents=(value:string|null)=>value!==null&&/^-?\d+$/.test(value)&&Number.isSafeInteger(Number(value))?Number(value)/100:null;
export default function EscenarioPlantilla({income,contribution,personalCents,afterPersonalCents,personalState,basis}:Props){
  const consolidated=basis==='CONSOLIDATED';
  const pool=!consolidated&&personalState==='PENDIENTE'?null:knownCents(personalCents),after=knownCents(afterPersonalCents);
  const pct=after!==null&&income!==null&&income!==0?100*after/income:null;
  const state=personalState==='ESTIMADO'||personalState==='REAL'?personalState:'PENDIENTE';
  return <div className="panel" aria-label="Escenario de Rentabilidad con personal">
    <h2>Margen después de personal</h2><p className="help">{consolidated?'Usa el margen consolidado de IO telecom y otros + Draxton (grupo) y el resultado después de personal enviados por el informe. No vuelve a restar la bolsa.':'Conserva el margen de contribución de la foto actual; la bolsa se muestra aparte.'}</p>
    <p className="small"><span className={`pill ${state==='REAL'?'ok':'mod'}`}>{state}</span> {state==='ESTIMADO'&&'Incluye costes estimados de la fuente del mes; no acredita nómina exacta ni cierre.'}</p>
    <div className="kpis" style={{marginTop:12}}>{[['Consolidado · antes de personal',contribution],['Bolsa de personal a clientes',pool],['Después de personal',after]].map(([label,value])=><div className="kpi" key={String(label)}><div className="eyebrow">{label}</div><div className="v">{value===null?'Pendiente':eur(value as number)}</div></div>)}<div className="kpi"><div className="eyebrow">Margen %</div><div className="v">{pct===null?'pendiente':`${pct.toLocaleString('es-ES',{maximumFractionDigits:1})} %`}</div></div></div>
    <p className="small muted">Área 5 mensual por defecto: coste empresa exacto si existe; si falta, promedio disponible hasta el mes marcado ESTIMADO. Sin fuente calculable, permanece pendiente. Sólo agregados del informe guardado.</p>
    <p className="small muted">Base 299/devengo, con las referencias desactivables que consten en el informe. Una asignación mensual declarada de cabeceras no acredita líneas fiscales ni el periodo de servicio ISP; el libro completo de ISP aún no está activado como fuente general. Este escenario no acredita cierre fiscal ni corrige la falta de documentos.</p>
  </div>;
}
