'use client';
import { useEffect,useState,type FormEvent } from 'react';
import { INVOICE_PROVIDER_KEYS,type InvoicePostResponse,type InvoiceMatrixResponse,type InvoicePermissionsResponse } from '@/lib/rentabilidad/invoice-native-types';
const API='/api/admin/rentabilidad/invoices-native';
export default function InvoiceNativeIntakePanel({canUpload}:{canUpload:boolean}){
 const [result,setResult]=useState<InvoicePostResponse|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [requestId,setRequestId]=useState(()=>crypto.randomUUID()),[annulRequest,setAnnulRequest]=useState(()=>crypto.randomUUID());
 const [year,setYear]=useState('2026'),[matrix,setMatrix]=useState<InvoiceMatrixResponse|null>(null),[permissions,setPermissions]=useState<InvoicePermissionsResponse|null>(null),[destination,setDestination]=useState<{pendingPath:string;folderPath:string;namespaceVerified:boolean}|null>(null);
 const enabled=canUpload&&permissions?.canUpload===true;
 async function read(path:string){const r=await fetch(path,{credentials:'same-origin',cache:'no-store'});const data=await r.json();if(!r.ok||data.ok!==true)throw Error(data.error??'Lectura no disponible');return data;}
 async function refresh(){try{setMatrix(await read(`${API}?year=${year}`));}catch{setNotice('Listado no disponible; no supone ausencia de facturas ni cobertura financiera.');}}
 useEffect(()=>{let active=true;Promise.all([read(`${API}?year=${year}`),read(API+'/permissions'),read(API+'/destination')]).then(([m,p,d])=>{if(active){setMatrix(m);setPermissions(p);setDestination(d);}}).catch(()=>{if(active)setNotice('Lectura nativa no disponible; conserva la sesión original y revisa el perímetro del proxy.');});return()=>{active=false;};},[year]);
 async function upload(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!enabled||busy)return;setBusy(true);setNotice('');try{
  const form=new FormData(e.currentTarget);form.set('requestId',requestId);
  const r=await fetch(API,{method:'POST',body:form,credentials:'same-origin',cache:'no-store'}),data=await r.json() as InvoicePostResponse;setResult(data);
  setNotice(data.ok?'Documento recibido; publicación financiera nativa pendiente.':('error' in data?data.error:'Recepción pendiente'));
  if(data.ok){setRequestId(crypto.randomUUID());setAnnulRequest(crypto.randomUUID());await refresh();}
 }catch{setNotice('Respuesta desconocida. Conserva PDF, metadatos y requestId; no inicies otra subida.');}finally{setBusy(false);}}
 async function annul(receiptId:string,e:FormEvent<HTMLFormElement>){e.preventDefault();if(!enabled||busy)return;const form=new FormData(e.currentTarget),reason=String(form.get('reason')??'').trim();if(reason.length<3)return;setBusy(true);try{
  const r=await fetch(`${API}/${receiptId}/annul`,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:annulRequest,reason})}),data=await r.json();
  setNotice(data.ok?'Anulación registrada sin borrar; publicación nativa pendiente.':data.error??'Anulación pendiente.');if(data.ok){setAnnulRequest(crypto.randomUUID());await refresh();}
 }catch{setNotice('Respuesta desconocida. No cambies motivo/requestId ni vuelvas a mover el PDF.');}finally{setBusy(false);}}
 async function grant(e:FormEvent<HTMLFormElement>){e.preventDefault();if(!permissions?.canManagePermissions||busy)return;const f=new FormData(e.currentTarget);setBusy(true);try{
  const r=await fetch(API+'/permissions',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'content-type':'application/json'},body:JSON.stringify({userId:Number(f.get('userId')),allowed:f.get('allowed')==='on',reason:String(f.get('reason')),expectedVersion:Number(f.get('expectedVersion'))})}),data=await r.json();
  setNotice(data.ok?'Permiso intake registrado. No concede acceso adicional al proxy ni a Rentabilidad.':('error' in data?data.error:'Recepción pendiente'));if(data.ok)setPermissions(await read(API+'/permissions'));
 }catch{setNotice('Permiso no confirmado; revisa la versión antes de reintentar.');}finally{setBusy(false);}}
 return <section aria-label="Recepción documental nativa"><h2>Recepción documental</h2><p>No publica rentabilidad ni presenta gasto REAL. ESTIMADO significa falta de recepción; no se calcula un importe sin fuente acreditada.</p>
  {destination&&<p>Destino nativo: {destination.pendingPath}. Hijos: {destination.folderPath}. La existencia física de proveedor/mes no está acreditada por este GET; sólo un POST autorizado y reservado puede crearlos.</p>}
  <label>Año de recepción<input type="number" min="2000" max="2099" value={year} onChange={e=>setYear(e.target.value)}/></label>
  <form onSubmit={upload}><fieldset disabled={!enabled||busy}><legend>Subir PDF verificado</legend>
   <label>Proveedor<select name="providerKey">{INVOICE_PROVIDER_KEYS.map(p=><option key={p}>{p}</option>)}</select></label>
   <label>Mes de servicio<input name="serviceMonth" type="month" required/></label><label>Número de factura<input name="invoiceNumber" required maxLength={120}/></label>
   <label>Fecha de emisión<input name="invoiceDate" type="date" required/></label><label>Neto EUR exacto<input name="netAmount" required inputMode="decimal" placeholder="100.25"/></label>
   <label>Versión del periodo<input name="expectedVersion" type="number" min="0" defaultValue="0" required/></label><label>Motivo<input name="reason" required minLength={3} maxLength={1000}/></label>
   <label>PDF original<input name="file" type="file" accept="application/pdf" required/></label><label>Metadatos humanos verificados, no OCR<textarea name="extraction" required placeholder={'{"humanVerified":true,"currency":"EUR","total":"100.25","lines":[{"description":"Servicio","netAmount":"100.25"}]}'}/></label>
   <p>El total y la suma de líneas deben coincidir exactamente con el neto EUR. SHA256 se calcula en servidor sobre el PDF. No se inventa IVA ni se reparte entre meses.</p><button type="submit">Subir documento</button>
  </fieldset></form>
  {result?.ok&&<p><a href={result.authenticatedWebUrl} target="_blank" rel="noopener noreferrer">PDF recibido autenticado</a> · Pendiente de publicación</p>}
  {matrix&&<table><caption>Estado de recepción documental, no proyección económica</caption><thead><tr><th>Proveedor</th><th>Mes</th><th>Estado</th><th>Versión</th><th>Documentos</th></tr></thead><tbody>{matrix.rows.map(row=><tr key={row.providerKey+row.serviceMonth}><td>{row.providerLabel}</td><td>{row.serviceMonth}</td><td>{row.status==='PENDIENTE_PUBLICACION'?'Recepción · pendiente de publicación':'Estimado orientativo · recepción pendiente'}<p>{row.notice}</p></td><td>{row.version}</td><td>{row.invoices.map(i=><div key={i.id}>{i.authenticatedWebUrl?<a href={i.authenticatedWebUrl} target="_blank" rel="noopener noreferrer">{i.number}</a>:i.number} · {i.receiptState}{i.receiptId&&i.receiptState==='ACTIVA'&&<form onSubmit={e=>annul(i.receiptId!,e)}><fieldset disabled={!enabled||busy}><label>Motivo de anulación<input name="reason" required minLength={3} maxLength={1000}/></label><button type="submit">Anular sin borrar</button></fieldset></form>}</div>)}</td></tr>)}</tbody></table>}
  {permissions?.canManagePermissions&&<form onSubmit={grant}><fieldset disabled={busy}><legend>Permiso intake · sólo propietario original 3</legend><p>No permite eludir el guard de lectura ni habilitar acceso de Lorena al proxy.</p><label>ID usuario activo<input name="userId" type="number" min="1" required/></label><label>Permitir intake<input name="allowed" type="checkbox"/></label><label>Versión actual<input name="expectedVersion" type="number" min="0" required defaultValue="0"/></label><label>Motivo<input name="reason" required minLength={3} maxLength={1000}/></label><button type="submit">Guardar permiso</button><ul>{permissions.grants.map(g=><li key={g.userId}>{g.userId}: {g.allowed?'permitido':'revocado'}, versión {g.version}</li>)}</ul></fieldset></form>}
  <p role="status">{notice}</p><p>requestId de subida: <code>{requestId}</code>. requestId de anulación: <code>{annulRequest}</code>.</p>
 </section>;
}
