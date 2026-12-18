'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraIcon, MapPinIcon, PaperClipIcon, XMarkIcon } from '@heroicons/react/24/outline';
import AvisosGastos from '@/components/area5/AvisosGastos';
import ResumenGastos from '@/components/area5/ResumenGastos';

interface Gasto {
  id: string; tipo: 'TICKET' | 'KILOMETRAJE'; fecha: string; concepto: string; categoria: string | null; proyecto: string | null; cliente: string | null;
  comercio: string | null; cifComercio: string | null; importe: number; tipoIva: number | null; importeIva: number | null; km: number | null; eurKm: number | null;
  ocrEstado: string; estado: 'BORRADOR' | 'PENDIENTE' | 'ACLARACION' | 'APROBADO' | 'RECHAZADO'; motivo: string | null; cierreId: string | null; tieneAdjunto: boolean;
}
interface Evento { id: number; actor: string; accion: string; texto: string | null; fecha: string }
const CATEGORIAS: Record<string, string> = { COMIDA: 'Comida', DIETA: 'Dieta', DESPLAZAMIENTO: 'Desplazamiento', COMBUSTIBLE: 'Combustible', PARKING: 'Aparcamiento', PEAJE: 'Peaje', ALOJAMIENTO: 'Alojamiento', MATERIAL: 'Material', FORMACION: 'Formación', OTROS: 'Otros' };
const ESTADO: Record<string, { t: string; c: string }> = {
  BORRADOR: { t: 'Borrador', c: 'bg-gray-100 text-gray-700' }, PENDIENTE: { t: 'En revisión', c: 'bg-amber-100 text-amber-800' },
  ACLARACION: { t: 'Necesita aclaración', c: 'bg-amber-100 text-amber-800' }, APROBADO: { t: 'Aprobado', c: 'bg-emerald-100 text-emerald-800' }, RECHAZADO: { t: 'Rechazado', c: 'bg-red-100 text-red-800' },
};
const EVENTOS: Record<string, string> = { CREADO: 'Gasto creado', EDITADO: 'Datos actualizados', MODIFICADO: 'Datos actualizados', ENVIADO: 'Enviado a revisión', APROBADO: 'Gasto aprobado', RECHAZADO: 'Gasto rechazado', ACLARACION_PEDIDA: 'Aclaración solicitada', ACLARACION_RESPONDIDA: 'Aclaración enviada', REABIERTO: 'Revisión reabierta', CERRADO: 'Incluido en el cierre' };
const eur = (n: number) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const hoy = () => new Date().toISOString().slice(0, 10);
const J = { 'Content-Type': 'application/json' };
const principal = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#FF5300] px-4 text-sm font-semibold text-white hover:bg-[#df4800] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5300] disabled:opacity-60';
const secundario = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-semibold text-[#2D2A26] hover:bg-gray-50 disabled:opacity-60';
const inp = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-gray-300 px-3 text-base focus:border-[#FF5300] focus:outline-none focus:ring-1 focus:ring-[#FF5300] disabled:bg-gray-50 sm:text-sm';
function validar(fecha: string, concepto: string, importe: number, max: number): string {
  if (!fecha) return 'Indica la fecha del gasto.';
  const d = new Date(fecha + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== fecha) return 'Revisa la fecha del gasto.';
  if (fecha > hoy()) return 'La fecha no puede ser futura.';
  const limite = new Date(hoy() + 'T00:00:00Z'); limite.setUTCMonth(limite.getUTCMonth() - 18);
  if (fecha < limite.toISOString().slice(0, 10)) return 'El gasto tiene más de 18 meses.';
  if (!concepto.trim()) return 'Indica el concepto o motivo del gasto.';
  if (!Number.isFinite(importe) || importe <= 0 || importe > max) return `Indica un valor mayor que cero y no superior a ${max.toLocaleString('es-ES')}.`;
  return '';
}

export default function MisGastosPage() {
  const [gastos, setGastos] = useState<Gasto[] | null>(null);
  const [nombre, setNombre] = useState('');
  const [error, setError] = useState('');
  const [subiendo, setSubiendo] = useState(false);
  const [abierto, setAbierto] = useState<Gasto | null>(null);
  const [km, setKm] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const galeriaRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  const enlaceAbierto = useRef(false);
  const cargar = useCallback(async () => {
    try {
      const r = await fetch('/api/empleado/mis-gastos', { cache: 'no-store' }); const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudieron cargar tus gastos.');
      setGastos(d.gastos); setNombre(d.empleado?.nombreCompleto || '');
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron cargar tus gastos.'); setGastos([]); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  useEffect(() => {
    if (gastos === null || enlaceAbierto.current) return;
    enlaceAbierto.current = true;
    const id = new URLSearchParams(window.location.search).get('gasto');
    if (id) abrirAviso(id);
  }, [gastos]);
  async function abrirAviso(id: string) {
    const g = gastos?.find(x => x.id === id); if (g) { setAbierto(g); return; }
    try {
      const r = await fetch(`/api/empleado/mis-gastos/${id}`, { cache: 'no-store' }); const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo abrir el gasto.'); setAbierto(d.gasto);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo abrir el gasto.'); }
  }
  async function subir(file: File) {
    setError(''); setSubiendo(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await fetch('/api/empleado/mis-gastos', { method: 'POST', body: fd }); const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'No se pudo subir el ticket.');
      // La subida solo crea un borrador. No se envía sin la confirmación de la persona.
      setAbierto(d.gasto); await cargar();
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo subir el ticket.'); }
    finally { setSubiendo(false); if (fileRef.current) fileRef.current.value = ''; if (galeriaRef.current) galeriaRef.current.value = ''; if (pdfRef.current) pdfRef.current.value = ''; }
  }
  const lista = gastos || [];
  const aprobado = lista.filter(g => g.estado === 'APROBADO').reduce((s, g) => s + g.importe, 0);
  const pendiente = lista.filter(g => g.estado === 'PENDIENTE').reduce((s, g) => s + g.importe, 0);
  return (
    <div style={{ fontFamily: 'var(--font-conciliar), Roboto, sans-serif' }} className="mx-auto min-w-0 max-w-4xl space-y-5 text-[#2D2A26]">
      <header>
        <h1 className="text-2xl font-bold">Mis gastos</h1>
        <p className="mt-1 text-sm text-gray-600">{nombre ? `${nombre} · ` : ''}Sube un gasto, revisa los datos y envíalo para su aprobación.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/*" capture="environment" aria-label="Foto del ticket" disabled={subiendo} className="hidden" onChange={e => e.target.files?.[0] && subir(e.target.files[0])} />
          <input ref={galeriaRef} type="file" accept="image/*" aria-label="Foto de la galería" disabled={subiendo} className="hidden" onChange={e => e.target.files?.[0] && subir(e.target.files[0])} />
          <input ref={pdfRef} type="file" accept="application/pdf" aria-label="PDF del ticket" disabled={subiendo} className="hidden" onChange={e => e.target.files?.[0] && subir(e.target.files[0])} />
          <button type="button" disabled={subiendo} aria-describedby="ayuda-foto-gasto" onClick={() => fileRef.current?.click()} className={`${principal} w-full sm:w-auto`}><CameraIcon aria-hidden="true" className="h-5 w-5" />{subiendo ? 'Leyendo el ticket…' : 'Subir foto del gasto'}</button>
          <button type="button" disabled={subiendo} onClick={() => setKm(true)} className={secundario}><MapPinIcon aria-hidden="true" className="h-5 w-5" />Kilometraje</button>
          <button type="button" disabled={subiendo} onClick={() => galeriaRef.current?.click()} className="min-h-11 px-2 text-sm font-medium underline">Elegir de galería</button>
          <button type="button" disabled={subiendo} onClick={() => pdfRef.current?.click()} className="min-h-11 px-2 text-sm font-medium underline">Adjuntar PDF</button>
        </div>
        <ol aria-label="Tres pasos para enviar un gasto" className="mt-3 grid grid-cols-3 gap-2 text-sm font-medium"><li>1. Foto</li><li>2. Revisar datos</li><li>3. Confirmar y enviar</li></ol>
        <p id="ayuda-foto-gasto" className="mt-2 text-xs text-gray-500">Haz la foto, revisa los datos propuestos y confirma. Si falta algún dato, complétalo antes de enviar.</p>
        {subiendo && <p role="status" className="mt-2 text-sm text-amber-800">Estamos preparando un borrador con las sugerencias de lectura. No se enviará automáticamente.</p>}
      </header>
      <ResumenGastos cifras={[
        { titulo: 'Borradores', valor: gastos === null ? '—' : lista.filter(g => g.estado === 'BORRADOR').length, nota: 'Por completar y enviar' },
        { titulo: 'En revisión', valor: gastos === null ? '—' : eur(pendiente), tono: 'ambar' },
        { titulo: 'Aprobado', valor: gastos === null ? '—' : eur(aprobado), tono: 'verde', nota: 'No confirma el abono en nómina' },
        { titulo: 'Necesitan aclaración', valor: gastos === null ? '—' : lista.filter(g => g.estado === 'ACLARACION').length, tono: 'ambar' },
      ]} />
      <AvisosGastos onAbrir={abrirAviso} />
      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"><p>{error}</p><button type="button" onClick={() => { setError(''); cargar(); }} className="min-h-11 font-semibold underline">Reintentar carga</button></div>}
      <section aria-label="Tus gastos">
        <h2 className="mb-3 font-semibold">Tus gastos</h2>
        {gastos === null && <p role="status" className="text-sm text-gray-500">Cargando gastos…</p>}
        {gastos?.length === 0 && !error && <div className="rounded-xl border border-dashed border-gray-300 p-5"><p className="text-sm text-gray-600">Aún no has subido gastos. Empieza con una foto de tu ticket.</p><button type="button" disabled={subiendo} aria-describedby="ayuda-foto-gasto" onClick={() => fileRef.current?.click()} className={`${principal} mt-3`}>Subir foto del gasto</button></div>}
        <ul className="space-y-2">{lista.map(g => <li key={g.id}>
          <button type="button" onClick={() => setAbierto(g)} className="flex min-h-14 w-full items-start justify-between gap-3 rounded-xl border border-gray-200 bg-white px-3 py-3 text-left hover:border-[#FF5300] sm:px-4">
            <div className="min-w-0"><p className="break-words font-medium">{g.concepto}</p><p className="mt-1 break-words text-xs text-gray-500">{g.fecha.split('-').reverse().join('/')} · {g.tipo === 'KILOMETRAJE' ? 'Kilometraje' : g.comercio || 'Ticket'}{g.tieneAdjunto && <PaperClipIcon aria-label="Con ticket adjunto" className="ml-1 inline h-3.5 w-3.5" />}</p></div>
            <div className="max-w-[48%] shrink-0 text-right"><p className="font-semibold tabular-nums">{g.importe > 0 ? eur(g.importe) : 'Por completar'}</p><span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium ${ESTADO[g.estado]?.c || 'bg-gray-100 text-gray-700'}`}>{g.cierreId && g.estado === 'APROBADO' ? 'Incluido en cierre' : ESTADO[g.estado]?.t || 'Por revisar'}</span><p className="mt-1 text-xs text-gray-500">Ver detalle</p></div>
          </button>
        </li>)}</ul>
      </section>
      {abierto && <Editor key={abierto.id} gasto={abierto} cerrar={() => { setAbierto(null); cargar(); }} />}
      {km && <KmForm cerrar={() => { setKm(false); cargar(); }} />}
    </div>
  );
}

function Modal({ titulo, cerrar, children }: { titulo: string; cerrar: () => void; children: React.ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null; closeRef.current?.focus();
    return () => anterior?.focus();
  }, []);
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" role="presentation" onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    if (e.key === 'Tab') {
      const elementos = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary')).filter(x => x.getClientRects().length > 0);
      const primero = elementos[0], ultimo = elementos[elementos.length - 1];
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo?.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero?.focus(); }
    }
  }}>
    <section role="dialog" aria-modal="true" aria-label={titulo} className="max-h-[94dvh] w-full min-w-0 max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-[#2D2A26] shadow-2xl sm:rounded-2xl sm:p-5">
      <div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-lg font-bold">{titulo}</h2><button ref={closeRef} type="button" onClick={cerrar} aria-label="Cerrar" className="min-h-11 min-w-11 rounded-lg p-2 hover:bg-gray-100"><XMarkIcon aria-hidden="true" className="h-5 w-5" /></button></div>{children}
    </section>
  </div>;
}

function KmForm({ cerrar }: { cerrar: () => void }) {
  const [f, setF] = useState({ fecha: hoy(), concepto: '', km: '', eurKm: '0.26', proyecto: '', cliente: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const imp = (Number(f.km) || 0) * (Number(f.eurKm) || 0);
  async function guardar(enviar: boolean) {
    const error = validar(f.fecha, f.concepto, Number(f.km), 5000) || (!Number.isFinite(Number(f.eurKm)) || Number(f.eurKm) <= 0 || Number(f.eurKm) > 2 ? 'Indica un precio por km mayor que cero y no superior a 2 €.' : '');
    if (error) { setErr(error); return; } setErr(''); setBusy(true);
    try {
      const r = await fetch('/api/empleado/mis-gastos', { method: 'POST', headers: J, body: JSON.stringify({ tipo: 'KILOMETRAJE', ...f, km: Number(f.km), eurKm: Number(f.eurKm), enviar }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'No se pudo guardar.'); cerrar();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); } finally { setBusy(false); }
  }
  return <Modal titulo="Añadir kilometraje" cerrar={cerrar}>
    <p className="mb-3 text-sm text-gray-600">Revisa el trayecto y el importe antes de confirmar. Todos estos campos son obligatorios.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium">Fecha *<input required type="date" max={hoy()} className={inp} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></label>
      <label className="text-sm font-medium sm:col-span-2">Origen, destino o motivo *<input required className={inp} maxLength={200} value={f.concepto} onChange={e => setF({ ...f, concepto: e.target.value })} placeholder="Ej.: Tarragona → Reus, visita cliente" /></label>
      <label className="text-sm font-medium">Kilómetros *<input required inputMode="decimal" className={inp} value={f.km} onChange={e => setF({ ...f, km: e.target.value.replace(',', '.') })} /></label>
      <label className="text-sm font-medium">€ por km *<input required inputMode="decimal" className={inp} value={f.eurKm} onChange={e => setF({ ...f, eurKm: e.target.value.replace(',', '.') })} /></label>
    </div>
    <details className="mt-3 rounded-lg border border-gray-200 p-3"><summary className="cursor-pointer text-sm font-medium">Cliente y proyecto (opcional)</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium">Cliente<input className={inp} maxLength={200} value={f.cliente} onChange={e => setF({ ...f, cliente: e.target.value })} /></label>
      <label className="text-sm font-medium">Proyecto<input className={inp} maxLength={200} value={f.proyecto} onChange={e => setF({ ...f, proyecto: e.target.value })} /></label>
    </div></details>
    <p className="mt-4 text-sm">Importe: <strong>{eur(imp)}</strong></p>
    {Number(f.eurKm) > 0.26 && <p className="mt-1 text-xs text-amber-800">Por encima de 0,26 €/km el exceso tributa en nómina.</p>}
    {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
    <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} onClick={() => guardar(false)} className={secundario}>Guardar borrador</button><button type="button" disabled={busy} onClick={() => guardar(true)} className={principal}>{busy ? 'Guardando…' : 'Confirmar y enviar'}</button></div>
  </Modal>;
}

function Editor({ gasto, cerrar }: { gasto: Gasto; cerrar: () => void }) {
  const editable = !gasto.cierreId && (gasto.estado === 'BORRADOR' || gasto.estado === 'ACLARACION');
  const [f, setF] = useState({ fecha: gasto.fecha, concepto: gasto.concepto, categoria: gasto.categoria || '', comercio: gasto.comercio || '', cifComercio: gasto.cifComercio || '', importe: gasto.importe ? String(gasto.importe) : '', tipoIva: gasto.tipoIva === null ? '' : String(gasto.tipoIva), proyecto: gasto.proyecto || '', cliente: gasto.cliente || '', km: gasto.km ? String(gasto.km) : '', eurKm: gasto.eurKm ? String(gasto.eurKm) : '' });
  const [respuesta, setRespuesta] = useState(''); const [eventos, setEventos] = useState<Evento[]>([]);
  const [err, setErr] = useState(''); const [aviso, setAviso] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { fetch(`/api/empleado/mis-gastos/${gasto.id}`).then(r => r.json()).then(d => setEventos(d.eventos || [])).catch(() => {}); }, [gasto.id]);
  const esKm = gasto.tipo === 'KILOMETRAJE';
  const body = () => esKm ? { fecha: f.fecha, concepto: f.concepto, km: Number(f.km), eurKm: Number(f.eurKm), proyecto: f.proyecto, cliente: f.cliente }
    : { fecha: f.fecha, concepto: f.concepto, categoria: f.categoria || null, comercio: f.comercio, cifComercio: f.cifComercio, importe: Number(f.importe), tipoIva: f.tipoIva === '' ? null : Number(f.tipoIva), proyecto: f.proyecto, cliente: f.cliente };
  async function guardar(enviar: boolean) {
    const error = validar(f.fecha, f.concepto, Number(esKm ? f.km : f.importe), esKm ? 5000 : 20000)
      || (esKm && (!Number.isFinite(Number(f.eurKm)) || Number(f.eurKm) <= 0 || Number(f.eurKm) > 2) ? 'Revisa el precio por km (hasta 2 €).' : '')
      || (enviar && !esKm && !gasto.tieneAdjunto ? 'Falta la foto o el PDF del ticket.' : '')
      || (enviar && gasto.estado === 'ACLARACION' && respuesta.trim().length < 3 ? 'Escribe la aclaración que te han pedido.' : '');
    if (error) { setErr(error); return; } setErr(''); setAviso(''); setBusy(true);
    try {
      const p = await fetch(`/api/empleado/mis-gastos/${gasto.id}`, { method: 'PATCH', headers: J, body: JSON.stringify(body()) });
      const pd = await p.json(); if (!p.ok) throw new Error(pd.error || 'No se pudo guardar.');
      if (!enviar) { if (pd.avisos?.length) setAviso(pd.avisos.join(' ')); else cerrar(); return; }
      // Solo esta acción explícita de revisión humana puede enviar el borrador.
      const s = await fetch(`/api/empleado/mis-gastos/${gasto.id}`, { method: 'POST', headers: J, body: JSON.stringify({ accion: 'enviar', texto: respuesta }) });
      const sd = await s.json(); if (!s.ok) throw new Error(sd.error || 'No se pudo enviar.'); cerrar();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo guardar.'); } finally { setBusy(false); }
  }
  async function borrar() {
    if (!confirm('¿Borrar este borrador?')) return; setBusy(true); setErr('');
    try { const r = await fetch(`/api/empleado/mis-gastos/${gasto.id}`, { method: 'DELETE' }); if (!r.ok) throw new Error((await r.json()).error || 'No se pudo borrar.'); cerrar(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'No se pudo borrar.'); } finally { setBusy(false); }
  }
  return <Modal titulo={esKm ? 'Revisa el kilometraje' : 'Revisa tu gasto'} cerrar={cerrar}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><span className={`rounded-full px-2 py-1 text-xs font-medium ${ESTADO[gasto.estado]?.c || 'bg-gray-100 text-gray-700'}`}>{ESTADO[gasto.estado]?.t || 'Por revisar'}</span>{gasto.tieneAdjunto && <a href={`/api/empleado/mis-gastos/${gasto.id}/adjunto`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold underline">Ver ticket</a>}</div>
    {gasto.motivo && (gasto.estado === 'ACLARACION' || gasto.estado === 'RECHAZADO') && <p className={`mb-3 break-words rounded-lg px-3 py-2 text-sm ${gasto.estado === 'RECHAZADO' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}><strong>{gasto.estado === 'RECHAZADO' ? 'Motivo del rechazo:' : 'Te preguntan:'}</strong> {gasto.motivo}</p>}
    {editable && <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{esKm ? 'Revisa el trayecto y el importe antes de confirmar.' : gasto.ocrEstado === 'OK' ? 'La lectura automática solo sugiere datos. Compáralos con el ticket antes de confirmar.' : 'Revisa y completa los datos del ticket. La lectura automática no ha completado este gasto.'} Los campos con * son obligatorios.</p>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium">Fecha *<input required type="date" max={hoy()} disabled={!editable || busy} className={inp} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></label>
      <label className="text-sm font-medium sm:col-span-2">{esKm ? 'Origen, destino o motivo *' : 'Concepto *'}<input required disabled={!editable || busy} maxLength={200} className={inp} value={f.concepto} onChange={e => setF({ ...f, concepto: e.target.value })} /></label>
      {esKm ? <><label className="text-sm font-medium">Kilómetros *<input required inputMode="decimal" disabled={!editable || busy} className={inp} value={f.km} onChange={e => setF({ ...f, km: e.target.value.replace(',', '.') })} /></label><label className="text-sm font-medium">€ por km *<input required inputMode="decimal" disabled={!editable || busy} className={inp} value={f.eurKm} onChange={e => setF({ ...f, eurKm: e.target.value.replace(',', '.') })} /></label></>
        : <label className="text-sm font-medium">Importe total (con IVA) € *<input required inputMode="decimal" disabled={!editable || busy} className={inp} value={f.importe} onChange={e => setF({ ...f, importe: e.target.value.replace(',', '.') })} /></label>}
    </div>
    <details className="mt-3 rounded-lg border border-gray-200 p-3"><summary className="cursor-pointer text-sm font-medium">{esKm ? 'Cliente y proyecto (opcional)' : 'Más datos · comercio, IVA y proyecto'}</summary><div className="mt-3 grid gap-3 sm:grid-cols-2">
      {!esKm && <><label className="text-sm font-medium">Categoría<select disabled={!editable || busy} className={inp} value={f.categoria} onChange={e => setF({ ...f, categoria: e.target.value })}><option value="">Sin indicar</option>{Object.entries(CATEGORIAS).map(([codigo, titulo]) => <option key={codigo} value={codigo}>{titulo}</option>)}</select></label>
        <label className="text-sm font-medium">Comercio<input disabled={!editable || busy} maxLength={200} className={inp} value={f.comercio} onChange={e => setF({ ...f, comercio: e.target.value })} /></label>
        <label className="text-sm font-medium">CIF del comercio<input disabled={!editable || busy} maxLength={40} className={inp} value={f.cifComercio} onChange={e => setF({ ...f, cifComercio: e.target.value })} /></label>
        <label className="text-sm font-medium">IVA<select disabled={!editable || busy} className={inp} value={f.tipoIva} onChange={e => setF({ ...f, tipoIva: e.target.value })}><option value="">Sin indicar</option><option value="0">0 % (exento)</option><option value="4">4 %</option><option value="10">10 %</option><option value="21">21 %</option>{f.tipoIva !== '' && !['0', '4', '10', '21'].includes(f.tipoIva) && <option value={f.tipoIva}>{f.tipoIva} % · revisar</option>}</select></label></>}
      <label className="text-sm font-medium">Cliente (si aplica)<input disabled={!editable || busy} maxLength={200} className={inp} value={f.cliente} onChange={e => setF({ ...f, cliente: e.target.value })} /></label><label className="text-sm font-medium">Proyecto (si aplica)<input disabled={!editable || busy} maxLength={200} className={inp} value={f.proyecto} onChange={e => setF({ ...f, proyecto: e.target.value })} /></label>
    </div></details>
    {gasto.estado === 'ACLARACION' && editable && <label className="mt-3 block text-sm font-medium">Tu aclaración *<textarea required disabled={busy} className={inp + ' py-2'} rows={3} maxLength={1000} value={respuesta} onChange={e => setRespuesta(e.target.value)} /></label>}
    {aviso && <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{aviso}</p>}
    {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
    {eventos.length > 0 && <details className="mt-4 text-sm text-gray-600"><summary className="min-h-11 cursor-pointer py-3 font-medium">Historial del gasto</summary><ul className="mt-2 space-y-2">{eventos.map(e => <li className="break-words" key={e.id}>{new Date(e.fecha).toLocaleString('es-ES')} · {EVENTOS[e.accion] || 'Actualización del gasto'}{e.texto ? ` — ${e.texto}` : ''}</li>)}</ul></details>}
    {editable && <div className="sticky bottom-0 mt-4 border-t border-gray-100 bg-white pt-3">
      <p className="mb-2 text-xs text-gray-600">Al confirmar, declaras que has revisado los datos. No se envía nada automáticamente.</p>
      <button type="button" disabled={busy} onClick={() => guardar(true)} className={`${principal} w-full`}>{busy ? 'Guardando…' : gasto.estado === 'ACLARACION' ? 'Confirmar aclaración y reenviar' : 'Confirmar revisión y enviar'}</button>
      <div className="mt-2 flex flex-wrap justify-between gap-2"><button type="button" disabled={busy} onClick={() => guardar(false)} className={secundario}>Guardar borrador</button>{gasto.estado === 'BORRADOR' && <button type="button" disabled={busy} onClick={borrar} className="min-h-11 px-3 text-sm font-medium text-red-700 hover:bg-red-50">Borrar</button>}</div>
    </div>}
  </Modal>;
}
