'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import ResumenGastos from './ResumenGastos';

type Tab = 'revisar' | 'cierre' | 'cuadre';
const eur = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €');
const eurC = (c: number | null) => (c === null ? '—' : eur(c / 100));
const fecha = (s: string) => s.slice(0, 10).split('-').reverse().join('/');
const J = { 'Content-Type': 'application/json' };
const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const periodoHumano = (p: string) => { const [y, m] = p.split('-').map(Number); return `${MESES[m]} ${y}`; };
const mesAnterior = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
const btn = 'inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FF5300] disabled:opacity-50';
const principal = `${btn} bg-[#FF5300] text-white hover:bg-[#df4800]`;
const secundario = `${btn} border border-gray-300 bg-white text-[#2D2A26] hover:bg-gray-50`;
const inp = 'min-h-11 max-w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-base focus:border-[#FF5300] focus:outline-none focus:ring-1 focus:ring-[#FF5300] sm:text-sm';
const estadoGasto: Record<string, { titulo: string; color: string }> = {
  PENDIENTE: { titulo: 'Por revisar', color: 'bg-amber-100 text-amber-800' }, ACLARACION: { titulo: 'Aclaración solicitada', color: 'bg-amber-100 text-amber-800' },
  APROBADO: { titulo: 'Aprobado', color: 'bg-emerald-100 text-emerald-800' }, RECHAZADO: { titulo: 'Rechazado', color: 'bg-red-100 text-red-800' },
};
const mensajeError = (e: unknown, defecto: string) => e instanceof Error ? e.message : defecto;

export default function GastosNominasClient() {
  const [tab, setTab] = useState<Tab>('revisar');
  return (
    <div style={{ fontFamily: 'var(--font-conciliar), Roboto, sans-serif' }} className="mx-auto w-full min-w-0 max-w-6xl p-3 text-[#2D2A26] sm:p-6">
      <h1 className="text-2xl font-bold">Gastos del personal y nóminas</h1>
      <p className="mt-1 text-sm text-gray-600">Revisa los gastos, prepara el cierre y comprueba su abono en nómina.</p>
      <div role="tablist" aria-label="Gastos y nóminas" className="mt-5 grid grid-cols-3 gap-1 border-b border-gray-200">
        {([['revisar', 'Por revisar'], ['cierre', 'Cierre mensual'], ['cuadre', 'Cuadre de nóminas']] as [Tab, string][]).map(([k, t]) => (
          <button type="button" id={`tab-${k}`} aria-controls={`panel-${k}`} key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-12 border-b-2 px-2 py-2 text-sm font-semibold ${tab === k ? 'border-[#FF5300] text-[#2D2A26]' : 'border-transparent text-gray-500 hover:text-[#2D2A26]'}`}>{t}</button>
        ))}
      </div>
      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-5 min-w-0">{tab === 'revisar' ? <Revisar /> : tab === 'cierre' ? <Cierre revisar={() => setTab('revisar')} /> : <Cuadre irCierre={() => setTab('cierre')} />}</div>
    </div>
  );
}

/* ------------------------------- Revisión ------------------------------- */
interface G { id: string; empleadoId: string; empleadoNombre: string; tipo: string; fecha: string; concepto: string; comercio: string | null; cliente: string | null; proyecto: string | null; importe: number; tipoIva: number | null; importeIva: number | null; km: number | null; eurKm: number | null; estado: string; motivo: string | null; tieneAdjunto: boolean; cierreId: string | null; ocrEstado: string; propio: boolean }
function Revisar() {
  const [estado, setEstado] = useState('PENDIENTE'); const [emp, setEmp] = useState('');
  const [d, setD] = useState<{ gastos: G[]; resumen: { estado: string; n: number }[]; empleados: { id: string; nombre: string }[] } | null>(null);
  const [err, setErr] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [decision, setDecision] = useState<{ id: string; accion: string } | null>(null); const [aviso, setAviso] = useState('');
  const decisionEnCurso = useRef(false);
  const [motivo, setMotivo] = useState<{ g: G; accion: 'rechazar' | 'aclaracion' } | null>(null); const [texto, setTexto] = useState('');
  const cargar = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/admin/area5-gastos?estado=${estado}${emp ? `&empleadoId=${emp}` : ''}`, { cache: 'no-store' }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudieron cargar los gastos.'); setErr(''); setD(j);
    } catch (e) { setErr(mensajeError(e, 'No se pudieron cargar los gastos.')); } finally { setLoading(false); }
  }, [estado, emp]);
  useEffect(() => { cargar(); }, [cargar]);
  async function decidir(g: G, accion: string, m?: string) {
    if (decisionEnCurso.current || g.propio) return;
    decisionEnCurso.current = true;
    setBusy(true); setDecision({ id: g.id, accion }); setErr(''); setAviso('');
    try {
      const r = await fetch(`/api/admin/area5-gastos/${g.id}`, { method: 'POST', headers: J, body: JSON.stringify({ accion, motivo: m }) }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo guardar la decisión.');
      setMotivo(null); setTexto(''); setAviso(accion === 'aprobar' ? 'Gasto aprobado. El abono en nómina se comprueba por separado.' : 'Decisión guardada.'); await cargar();
    } catch (e) { setErr(mensajeError(e, 'No se pudo guardar la decisión.')); } finally { decisionEnCurso.current = false; setBusy(false); setDecision(null); }
  }
  const n = (e: string) => d ? d.resumen.find(x => x.estado === e)?.n ?? 0 : '—';
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-gray-600">Comprueba el ticket y aprueba el gasto, o pide una aclaración.</p><button type="button" disabled={loading || busy} onClick={cargar} className={principal}>{loading ? 'Cargando…' : 'Actualizar gastos'}</button></div>
    <ResumenGastos cifras={[{ titulo: 'Por revisar', valor: n('PENDIENTE'), tono: 'ambar' }, { titulo: 'Con aclaración', valor: n('ACLARACION'), tono: 'ambar' }, { titulo: 'Aprobados', valor: n('APROBADO'), tono: 'verde' }, { titulo: 'Rechazados', valor: n('RECHAZADO'), tono: 'rojo' }]} />
    <p className="text-xs text-gray-500">Las cifras corresponden a todos los trabajadores. Los filtros solo cambian la lista.</p>
    <div className="grid gap-3 sm:flex sm:flex-wrap"><label className="text-sm font-medium">Estado<select disabled={busy} className={`${inp} mt-1 block w-full`} value={estado} onChange={e => setEstado(e.target.value)}><option value="PENDIENTE">Por revisar</option><option value="ACLARACION">Aclaración solicitada</option><option value="APROBADO">Aprobados</option><option value="RECHAZADO">Rechazados</option><option value="todos">Todos</option></select></label>
      <label className="min-w-0 text-sm font-medium">Trabajador<select disabled={busy} className={`${inp} mt-1 block w-full`} value={emp} onChange={e => setEmp(e.target.value)}><option value="">Todos los trabajadores</option>{d?.empleados.map(x => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select></label></div>
    {err && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
    <p role="status" aria-atomic="true" className="text-sm text-[#2D2A26]">{decision ? decision.accion === 'aprobar' ? 'Aprobando gasto…' : 'Guardando decisión…' : aviso}</p>
    {loading && <p role="status" className="text-sm text-gray-500">Cargando la lista…</p>}
    {!loading && d?.gastos.length === 0 && <p className="rounded-xl border border-dashed border-gray-300 p-5 text-sm text-gray-600">No hay gastos en esta vista. Cambia el estado o el trabajador para consultar otros.</p>}
    {!loading && <ul aria-label="Gastos del personal" className="space-y-3">{d?.gastos.map(g => <li key={g.id}><article aria-busy={decision?.id === g.id} className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4">
      <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="break-words font-semibold">{g.empleadoNombre}</h2><p className="mt-1 break-words text-sm">{g.concepto}</p><p className="mt-1 text-xs text-gray-500">{fecha(g.fecha)} · {g.tipo === 'KILOMETRAJE' ? 'Kilometraje' : 'Ticket'}</p></div>
        <div className="max-w-[46%] shrink-0 text-right"><p className="font-bold tabular-nums sm:text-lg">{eur(g.importe)}</p><span className={`mt-1 inline-block rounded-full px-2 py-1 text-xs font-medium ${estadoGasto[g.estado]?.color || 'bg-amber-100 text-amber-800'}`}>{estadoGasto[g.estado]?.titulo || 'Por revisar'}</span></div></div>
      <div className="mt-3 flex flex-wrap items-center gap-2">{g.tieneAdjunto && <a className={secundario} href={`/api/empleado/mis-gastos/${g.id}/adjunto`} target="_blank" rel="noreferrer">Ver ticket</a>}{g.estado === 'PENDIENTE' && !g.propio && <button type="button" disabled={busy} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`} onClick={() => decidir(g, 'aprobar')}>{decision?.id === g.id && decision.accion === 'aprobar' ? 'Aprobando…' : 'Aprobar gasto'}</button>}</div>
      {g.estado === 'PENDIENTE' && g.propio && <p className="mt-3 text-sm text-amber-800">Es tu gasto: debe revisarlo la otra persona.</p>}
      <details className="mt-3 border-t border-gray-100 pt-1"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Detalle y otras acciones</summary>
        <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-xs text-gray-500">{g.tipo === 'KILOMETRAJE' ? 'Trayecto' : 'Comercio e IVA'}</dt><dd className="break-words">{g.tipo === 'KILOMETRAJE' ? `${g.km} km × ${g.eurKm} €/km` : [g.comercio, g.tipoIva !== null ? `IVA ${g.tipoIva} % (${eur(g.importeIva)})` : 'Sin IVA indicado'].filter(Boolean).join(' · ')}</dd></div>{(g.cliente || g.proyecto) && <div><dt className="text-xs text-gray-500">Cliente y proyecto</dt><dd className="break-words">{[g.cliente, g.proyecto].filter(Boolean).join(' / ')}</dd></div>}</dl>
        {g.motivo && <p className="mt-2 break-words rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Nota: {g.motivo}</p>}
        {g.estado === 'PENDIENTE' && !g.propio && <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} className={`${btn} border border-amber-300 text-amber-900`} onClick={() => { setMotivo({ g, accion: 'aclaracion' }); setTexto(''); }}>Pedir aclaración</button><button type="button" disabled={busy} className={`${btn} border border-red-300 text-red-700`} onClick={() => { setMotivo({ g, accion: 'rechazar' }); setTexto(''); }}>Rechazar</button></div>}
        {(g.estado === 'APROBADO' || g.estado === 'RECHAZADO') && !g.cierreId && !g.propio && <button type="button" disabled={busy} className={`${secundario} mt-3`} onClick={() => decidir(g, 'reabrir')}>Reabrir revisión</button>}
        {g.cierreId && <p className="mt-2 text-sm text-gray-600">Incluido en un cierre mensual; no se puede modificar.</p>}
      </details>
    </article></li>)}</ul>}
    {motivo && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onKeyDown={e => { if (e.key === 'Escape' && !busy) setMotivo(null); }}><section role="dialog" aria-modal="true" aria-labelledby="motivo-titulo" className="max-h-[94dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
      <h2 id="motivo-titulo" className="font-bold">{motivo.accion === 'rechazar' ? 'Motivo del rechazo' : 'Qué aclaración necesitas'}</h2><p className="mt-1 break-words text-sm text-gray-600">{motivo.g.empleadoNombre} · {motivo.g.concepto}</p>
      <label className="mt-3 block text-sm font-medium">Mensaje al trabajador *<textarea required autoFocus disabled={busy} rows={4} maxLength={1000} value={texto} onChange={e => setTexto(e.target.value)} className={`${inp} mt-1 w-full py-2`} /></label>
      {err && <p role="alert" className="mt-2 text-sm text-red-700">{err}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} className={secundario} onClick={() => setMotivo(null)}>Cancelar</button><button type="button" disabled={busy || texto.trim().length < 3} className={principal} onClick={() => decidir(motivo.g, motivo.accion, texto)}>{busy ? 'Enviando…' : 'Enviar al trabajador'}</button></div>
    </section></div>}
  </div>;
}

/* ----------------------------- Cierre mensual ----------------------------- */
interface Trab { empleadoId: string; nombre: string; nif: string; n: number; total: number; km?: number; importeKm?: number; tickets?: number }
interface CierreFila { id: string; periodo: string; estado: string; n: number; total: number; creadoAt: string; enviadoAt: string | null }
interface CierreDet { id: string; periodo: string; estado: 'PREPARADO' | 'ENVIADO'; destinatario: string | null; asunto: string | null; cuerpo: string | null; enviadoAt: string | null; enviadoPor: string | null }
function Cierre({ revisar }: { revisar: () => void }) {
  const [periodo, setPeriodo] = useState(mesAnterior()); const [lista, setLista] = useState<CierreFila[]>([]);
  const [prev, setPrev] = useState<{ candidatos: Trab[]; sinResolver: number; cierreId: string | null } | null>(null);
  const [sel, setSel] = useState<string | null>(null); const [det, setDet] = useState<{ cierre: CierreDet; trabajadores: Trab[] } | null>(null);
  const [b, setB] = useState({ destinatario: '', asunto: '', cuerpo: '' }); const [err, setErr] = useState(''); const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const correoRef = useRef<HTMLDetailsElement>(null);
  const cargarLista = useCallback(async () => {
    if (!periodo) { setPrev(null); setLoading(false); return; } setLoading(true);
    try {
      const r = await fetch(`/api/admin/area5-gastos/cierres?preview=${periodo}`, { cache: 'no-store' }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudieron cargar los cierres.'); setErr(''); setLista(j.cierres); setPrev(j.preview);
    } catch (e) { setErr(mensajeError(e, 'No se pudieron cargar los cierres.')); } finally { setLoading(false); }
  }, [periodo]);
  useEffect(() => { cargarLista(); }, [cargarLista]);
  const abrir = useCallback(async (id: string) => {
    try {
      const r = await fetch(`/api/admin/area5-gastos/cierres/${id}`, { cache: 'no-store' }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo abrir el cierre.'); setErr(''); setSel(id); setDet(j); setB({ destinatario: j.cierre.destinatario || '', asunto: j.cierre.asunto || '', cuerpo: j.cierre.cuerpo || '' });
    } catch (e) { setErr(mensajeError(e, 'No se pudo abrir el cierre.')); }
  }, []);
  async function cerrar() {
    if (!confirm(`¿Cerrar ${periodoHumano(periodo)}? Los gastos aprobados quedan congelados en este cierre.`)) return; setBusy(true); setOk('');
    try {
      const r = await fetch('/api/admin/area5-gastos/cierres', { method: 'POST', headers: J, body: JSON.stringify({ periodo }) }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo cerrar el mes.'); setErr(''); await cargarLista(); await abrir(j.id);
    } catch (e) { setErr(mensajeError(e, 'No se pudo cerrar el mes.')); } finally { setBusy(false); }
  }
  async function patch(body: object, msg: string) {
    if (!sel) return; setBusy(true);
    try {
      const r = await fetch(`/api/admin/area5-gastos/cierres/${sel}`, { method: 'PATCH', headers: J, body: JSON.stringify(body) }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo guardar el cierre.'); setErr(''); setOk(msg); await cargarLista(); await abrir(sel);
    } catch (e) { setErr(mensajeError(e, 'No se pudo guardar el cierre.')); } finally { setBusy(false); }
  }
  async function deshacer() {
    if (!sel || !confirm('¿Deshacer este cierre? Los gastos vuelven a quedar como aprobados sin cerrar.')) return; setBusy(true);
    try {
      const r = await fetch(`/api/admin/area5-gastos/cierres/${sel}`, { method: 'DELETE' }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo deshacer el cierre.'); setSel(null); setDet(null); setOk('Cierre deshecho.'); await cargarLista();
    } catch (e) { setErr(mensajeError(e, 'No se pudo deshacer el cierre.')); } finally { setBusy(false); }
  }
  const mailto = `mailto:${encodeURIComponent(b.destinatario)}?subject=${encodeURIComponent(b.asunto)}&body=${encodeURIComponent(b.cuerpo)}`;
  const enviado = det?.cierre.estado === 'ENVIADO'; const filas = det ? det.trabajadores : prev && !prev.cierreId ? prev.candidatos : [];
  const cifrasListas = det || (prev && !prev.cierreId);
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-gray-600">Cierra los gastos aprobados y prepara los archivos para la gestoría.</p><label className="mt-3 block text-sm font-medium">Mes a cerrar<input type="month" disabled={busy} className={`${inp} mt-1 block`} value={periodo} onChange={e => { setPeriodo(e.target.value); setPrev(null); setSel(null); setDet(null); setOk(''); }} /></label></div>
      {!det && prev && !prev.cierreId && <button type="button" className={principal} disabled={busy || loading || !prev.candidatos.length} onClick={cerrar}>{busy ? 'Preparando…' : 'Cerrar mes y preparar paquete'}</button>}
      {!det && prev?.cierreId && <button type="button" disabled={busy || loading} className={principal} onClick={() => abrir(prev.cierreId!)}>Abrir cierre del mes</button>}
      {det && sel && <a className={principal} href={`/api/admin/area5-gastos/cierres/${sel}/paquete?formato=excel`}>Descargar Excel completo</a>}
    </div>
    <ResumenGastos cifras={[
      { titulo: 'Total del cierre', valor: cifrasListas ? eur(filas.reduce((s, t) => s + t.total, 0)) : '—', tono: 'verde' },
      { titulo: 'Gastos incluidos', valor: cifrasListas ? filas.reduce((s, t) => s + t.n, 0) : '—' },
      { titulo: 'Trabajadores', valor: cifrasListas ? filas.length : '—' },
      ...(!det ? [{ titulo: 'Por resolver fuera del cierre', valor: prev ? prev.sinResolver : '—', tono: 'ambar' as const }] : []),
    ]} />
    {err && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><p>{err}</p><button type="button" disabled={busy || loading} className={`${btn} underline`} onClick={cargarLista}>Reintentar carga</button></div>}
    {ok && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{ok}</p>}
    {!det && prev && !prev.cierreId && prev.sinResolver > 0 && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><p>{prev.sinResolver} {prev.sinResolver === 1 ? 'gasto sin resolver quedará fuera' : 'gastos sin resolver quedarán fuera'} del cierre.</p><button type="button" className={secundario} onClick={revisar}>Revisar gastos</button></div>}
    {loading && !det && <p role="status" className="text-sm text-gray-500">Cargando el cierre…</p>}
    {((prev && !prev.cierreId && !loading) || det) && <section aria-label="Trabajadores del cierre">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{det ? `Cierre de ${periodoHumano(det.cierre.periodo)}` : `Se incluirán en ${periodoHumano(periodo)}`}</h2>{det && <span className={`rounded-full px-2 py-1 text-xs font-medium ${enviado ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{enviado ? 'Marcado como enviado' : 'Preparado · sin enviar'}</span>}</div>
      <TablaTrab filas={filas} acciones={det && sel ? t => <span className="flex flex-wrap gap-2"><a className="inline-flex min-h-11 items-center font-medium underline" href={`/api/admin/area5-gastos/cierres/${sel}/paquete?formato=excel&empleadoId=${t.empleadoId}`}>Excel</a><a className="inline-flex min-h-11 items-center font-medium underline" href={`/api/admin/area5-gastos/cierres/${sel}/paquete?formato=pdf&empleadoId=${t.empleadoId}`}>PDF con tickets</a></span> : undefined} />
    </section>}
    {det && sel && <div className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-gray-600">{enviado ? 'El envío a la gestoría está confirmado.' : 'El panel no envía correos. Descarga los archivos y adjúntalos en tu correo.'}</p>{!enviado && <button type="button" className={secundario} onClick={() => { if (correoRef.current) { correoRef.current.open = true; correoRef.current.querySelector('input')?.focus(); } }}>Preparar correo</button>}</div>
      <details ref={correoRef} className="mt-2"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Correo y acciones del cierre</summary>
        {enviado && <p className="mb-3 text-sm text-gray-600">{det.cierre.enviadoAt ? `Confirmado el ${fecha(det.cierre.enviadoAt)}` : 'Envío confirmado'}{det.cierre.enviadoPor ? ` por ${det.cierre.enviadoPor}` : ''}.</p>}
        <label className="block text-sm font-medium">Correo de la gestoría<input type="email" placeholder="Correo de la gestoría" disabled={enviado || busy} className={`${inp} mt-1 w-full`} value={b.destinatario} onChange={e => setB({ ...b, destinatario: e.target.value })} /></label>
        <label className="mt-3 block text-sm font-medium">Asunto<input disabled={enviado || busy} className={`${inp} mt-1 w-full`} value={b.asunto} onChange={e => setB({ ...b, asunto: e.target.value })} /></label>
        <label className="mt-3 block text-sm font-medium">Mensaje<textarea rows={8} disabled={enviado || busy} className={`${inp} mt-1 w-full py-2`} value={b.cuerpo} onChange={e => setB({ ...b, cuerpo: e.target.value })} /></label>
        {!enviado && <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} className={secundario} onClick={() => patch({ accion: 'borrador', ...b }, 'Borrador guardado.')}>Guardar borrador</button>
          <button type="button" disabled={busy} className={secundario} onClick={async () => { try { if (!navigator.clipboard) throw new Error(); await navigator.clipboard.writeText(`${b.asunto}\n\n${b.cuerpo}`); setOk('Texto copiado.'); } catch { setErr('No se pudo copiar. Selecciona el texto del mensaje.'); } }}>Copiar texto</button>
          <a className={secundario} href={mailto}>Abrir en mi correo</a><button type="button" disabled={busy} className={`${btn} bg-emerald-700 text-white`} onClick={() => confirm('¿Confirmas que YA has enviado este paquete a la gestoría?') && patch({ accion: 'marcar_enviado' }, 'Cierre marcado como enviado.')}>Ya lo he enviado</button>
          <button type="button" disabled={busy} className={`${btn} text-red-700`} onClick={deshacer}>Deshacer cierre</button></div>}
      </details>
    </div>}
    {lista.length > 0 && <details className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Historial de cierres · {lista.length}</summary><ul className="divide-y divide-gray-100">{lista.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3"><div className="min-w-0 text-sm"><p className="font-medium">{periodoHumano(c.periodo)}</p><p className="mt-1 text-xs text-gray-600">{c.n} gastos · {eur(c.total)} · {c.estado === 'ENVIADO' ? `Enviado${c.enviadoAt ? ' el ' + fecha(c.enviadoAt) : ''}` : 'Sin enviar'}</p></div><button type="button" disabled={busy} className={secundario} onClick={() => abrir(c.id)}>Abrir cierre</button></li>)}</ul></details>}
  </div>;
}
function TablaTrab({ filas, acciones }: { filas: Trab[]; acciones?: (t: Trab) => React.ReactNode }) {
  const tot = filas.reduce((s, f) => s + Math.round(f.total * 100), 0) / 100;
  return <>
    <p className="mt-2 text-xs text-gray-500 sm:hidden">Desliza la tabla para ver todas las columnas.</p>
    <div role="region" aria-label="Resumen por trabajador; tabla desplazable" tabIndex={0} className="mt-2 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-gray-200 bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FF5300]">
      <table className="w-full min-w-[440px] text-sm"><caption className="sr-only">Gastos e importes por trabajador del cierre</caption><thead className="bg-gray-50 text-left text-xs text-gray-600"><tr><th scope="col" className="px-3 py-3">Trabajador</th><th scope="col" className="px-3 py-3 text-right">Gastos</th><th scope="col" className="px-3 py-3 text-right">Total</th>{acciones && <th scope="col" className="px-3 py-3">Descargas</th>}</tr></thead>
        <tbody className="divide-y divide-gray-100">{filas.map(f => <tr key={f.empleadoId}><th scope="row" className="px-3 py-3 text-left font-medium">{f.nombre}</th><td className="px-3 py-3 text-right tabular-nums">{f.n}</td><td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">{eur(f.total)}</td>{acciones && <td className="px-3 py-2">{acciones(f)}</td>}</tr>)}{!filas.length && <tr><td colSpan={acciones ? 4 : 3} className="px-3 py-6 text-center text-gray-500">No hay gastos aprobados pendientes de cerrar.</td></tr>}</tbody>
        {filas.length > 0 && <tfoot className="bg-gray-50 font-semibold"><tr><th scope="row" className="px-3 py-3 text-left">Total</th><td className="px-3 py-3 text-right tabular-nums">{filas.reduce((s, f) => s + f.n, 0)}</td><td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{eur(tot)}</td>{acciones && <td />}</tr></tfoot>}
      </table>
    </div>
  </>;
}

/* ------------------------------ Cuadre de nóminas ------------------------------ */
interface Fila { empleadoId: string; nombre: string; estado: string; aprobadoCents: number; numGastos: number; nominaCents: number | null; diferenciaCents: number | null; kmAprobadoCents: number; kmNominaCents: number | null; mensaje: string; fuente: string; conceptos: { codigo: string; concepto: string; importeCents: number; esGasto: boolean; dudoso: boolean }[] }
const BADGE: Record<string, string> = { CUADRA: 'bg-emerald-100 text-emerald-800', DIFERENCIA: 'bg-red-100 text-red-800', SIN_NOMINA: 'bg-amber-100 text-amber-800', SIN_DESGLOSE: 'bg-amber-100 text-amber-800', REVISAR: 'bg-amber-100 text-amber-800' };
const ETQ: Record<string, string> = { CUADRA: 'Cuadra', DIFERENCIA: 'Con diferencia', SIN_NOMINA: 'Falta nómina', SIN_DESGLOSE: 'Falta desglose', REVISAR: 'Necesita revisión' };
function Cuadre({ irCierre }: { irCierre: () => void }) {
  const [periodo, setPeriodo] = useState(mesAnterior());
  const [d, setD] = useState<{ cierre: { estado: string } | null; filas: Fila[]; nominasCargadas: number; resumen: { cuadran: number; diferencias: number; pendientes: number } } | null>(null);
  const [err, setErr] = useState(''); const [imp, setImp] = useState<{ archivo: string; ok: boolean; trabajador?: string; conceptos?: number; dudosos?: number; error?: string }[] | null>(null);
  const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true); const [abierta, setAbierta] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null); const resultadosRef = useRef<HTMLDetailsElement>(null);
  const cargar = useCallback(async () => {
    if (!periodo) { setD(null); setLoading(false); return; } setLoading(true);
    try {
      const r = await fetch(`/api/admin/area5-gastos/nominas?periodo=${periodo}`, { cache: 'no-store' }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudo cargar el cuadre.'); setErr(''); setD(j);
    } catch (e) { setErr(mensajeError(e, 'No se pudo cargar el cuadre.')); } finally { setLoading(false); }
  }, [periodo]);
  useEffect(() => { cargar(); }, [cargar]);
  async function importar(files: FileList | null) {
    if (!files?.length) return; setBusy(true); setImp(null); setErr('');
    try {
      const fd = new FormData(); fd.append('periodo', periodo); Array.from(files).forEach(f => fd.append('files', f));
      const r = await fetch('/api/admin/area5-gastos/nominas', { method: 'POST', body: fd }); const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'No se pudieron leer las nóminas.'); setImp(j.resultados); await cargar();
    } catch (e) { setErr(mensajeError(e, 'No se pudieron leer las nóminas.')); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-gray-600">Sube las nóminas individuales y comprueba si coinciden con el cierre.</p><label className="mt-3 block text-sm font-medium">Mes de la nómina<input type="month" disabled={busy} className={`${inp} mt-1 block`} value={periodo} onChange={e => { setPeriodo(e.target.value); setD(null); setImp(null); setAbierta(null); }} /></label></div>
      <input ref={fileRef} type="file" accept="application/pdf" multiple className="hidden" disabled={busy || !periodo} onChange={e => importar(e.target.files)} /><button type="button" disabled={busy || !periodo} className={principal} onClick={() => fileRef.current?.click()}>{busy ? 'Leyendo nóminas…' : 'Subir nóminas (PDF)'}</button>
    </div>
    <ResumenGastos cifras={[{ titulo: 'Nóminas cargadas', valor: d?.nominasCargadas ?? '—' }, { titulo: 'Cuadran', valor: d?.resumen.cuadran ?? '—', tono: 'verde' }, { titulo: 'Con diferencia', valor: d?.resumen.diferencias ?? '—', tono: 'rojo' }, { titulo: 'Pendientes de revisar', valor: d?.resumen.pendientes ?? '—', tono: 'ambar' }]} />
    <p className="text-xs text-gray-500">Aquí se leen los conceptos de gasto para el cuadre. La importación general sigue en «Importar Nóminas».</p>
    {err && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><p>{err}</p><button type="button" disabled={loading || busy} className={`${btn} underline`} onClick={cargar}>Reintentar carga</button></div>}
    {imp && <div className="rounded-xl border border-gray-200 bg-white p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p role="status" className="text-sm">{imp.filter(r => r.ok).length} {imp.filter(r => r.ok).length === 1 ? 'nómina leída' : 'nóminas leídas'}{imp.some(r => !r.ok) ? ` · ${imp.filter(r => !r.ok).length} con errores` : ''}.</p><button type="button" className={secundario} onClick={() => { if (resultadosRef.current) resultadosRef.current.open = true; }}>Ver resultado</button></div>
      <details ref={resultadosRef} className="mt-1"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Detalle de la lectura</summary><ul className="space-y-2 text-sm">{imp.map((r, i) => <li key={i} className={`break-words rounded-lg p-3 ${r.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}><p className="font-medium">{r.archivo}</p><p>{r.ok ? `${r.trabajador || 'Trabajador identificado'} · ${r.conceptos ?? 0} conceptos de gasto${r.dudosos ? ` · ${r.dudosos} por revisar` : ''}` : r.error || 'No se pudo leer este archivo.'}</p></li>)}</ul></details>
    </div>}
    {d && !d.cierre && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900"><p>Falta el cierre de {periodoHumano(periodo)} para comparar los gastos.</p><button type="button" className={secundario} onClick={irCierre}>Preparar cierre</button></div>}
    {loading && <p role="status" className="text-sm text-gray-500">Cargando el cuadre…</p>}
    {!loading && d && d.filas.length > 0 && <section aria-label="Cuadre por trabajador">
      <h2 className="font-semibold">Comparación de {periodoHumano(periodo)}</h2><p className="mt-1 text-xs text-gray-500">Abre un trabajador para ver el desglose.<span className="sm:hidden"> Desliza la tabla para ver todas las columnas.</span></p>
      <div role="region" aria-label="Cuadre de nóminas; tabla desplazable" tabIndex={0} className="mt-3 max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-gray-200 bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FF5300]">
        <table className="w-full min-w-[660px] text-sm"><caption className="sr-only">Gastos aprobados, importes en nómina y diferencias por trabajador</caption><thead className="bg-gray-50 text-left text-xs text-gray-600"><tr><th scope="col" className="px-3 py-3">Trabajador</th><th scope="col" className="px-3 py-3 text-right">Aprobado</th><th scope="col" className="px-3 py-3 text-right">En nómina</th><th scope="col" className="px-3 py-3 text-right">Diferencia</th><th scope="col" className="px-3 py-3">Estado</th></tr></thead>
          <tbody className="divide-y divide-gray-100">{d.filas.map(f => <Fragment key={f.empleadoId}>
            <tr className="hover:bg-gray-50"><th scope="row" className="px-3 py-2 text-left font-medium"><button type="button" aria-expanded={abierta === f.empleadoId} aria-controls={`detalle-${f.empleadoId}`} className="min-h-11 w-full text-left underline decoration-gray-300 underline-offset-4" onClick={() => setAbierta(abierta === f.empleadoId ? null : f.empleadoId)}>{f.nombre}<span className="mt-1 block text-xs font-normal text-gray-500">{f.numGastos} gastos · {abierta === f.empleadoId ? 'Ocultar detalle' : 'Ver detalle'}</span></button></th>
              <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{eurC(f.aprobadoCents)}</td><td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{eurC(f.nominaCents)}</td><td className={`whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums ${f.diferenciaCents ? 'text-red-700' : ''}`}>{eurC(f.diferenciaCents)}</td><td className="px-3 py-3"><span className={`inline-block rounded-full px-2 py-1 text-xs font-medium ${BADGE[f.estado] || 'bg-amber-100 text-amber-800'}`}>{ETQ[f.estado] || 'Necesita revisión'}</span></td>
            </tr>
            {abierta === f.empleadoId && <tr id={`detalle-${f.empleadoId}`} className="bg-gray-50"><td colSpan={5} className="px-4 py-3 text-sm text-gray-700"><div className="max-w-xl whitespace-normal"><p className="font-medium">{f.mensaje}</p>{f.kmNominaCents !== null && <p className="mt-2">Kilometraje: aprobado {eurC(f.kmAprobadoCents)} · en nómina {eurC(f.kmNominaCents)}</p>}
              {f.conceptos.length > 0 && <ul className="mt-2 space-y-1">{f.conceptos.map((c, i) => <li key={i} className="break-words">{c.concepto}: {c.dudoso ? 'importe por revisar' : eurC(c.importeCents)}</li>)}</ul>}
              {f.fuente === 'TOTAL_NOMINA' && <p className="mt-2 text-xs text-gray-500">Comparado con el total de reintegros importado, sin desglose por concepto.</p>}
              {(f.estado === 'SIN_NOMINA' || f.estado === 'SIN_DESGLOSE' || f.estado === 'REVISAR') && <button type="button" disabled={busy} className={`${secundario} mt-3`} onClick={() => fileRef.current?.click()}>Subir nómina individual</button>}
            </div></td></tr>}
          </Fragment>)}</tbody>
        </table>
      </div>
    </section>}
    {!loading && d && d.cierre && d.filas.length === 0 && <p className="rounded-xl border border-dashed border-gray-300 p-5 text-sm text-gray-600">No hay trabajadores que cuadrar este mes.</p>}
  </div>;
}
