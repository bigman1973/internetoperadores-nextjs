'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BellAlertIcon } from '@heroicons/react/24/outline';

interface Aviso { id: number; tipo: string; texto: string; gastoId: string | null; leido: boolean; fecha: string }
interface Resp { revisor: boolean; noLeidos: number; avisos: Aviso[]; pendientesRevision: number }
const mensajes: Record<string, string> = {
  APROBADO: 'Tu gasto está aprobado.', RECHAZADO: 'Un gasto ha sido rechazado. Consulta el motivo.',
  ACLARACION: 'Necesitan una aclaración de tu gasto.', NUEVO_GASTO: 'Hay un nuevo gasto por revisar.',
  RESPUESTA: 'Han respondido a una aclaración.',
};
const accion = 'inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white px-3 text-sm font-semibold text-[#2D2A26] hover:border-[#FF5300] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#FF5300]';

/** Avisos dentro del panel. El historial y los textos completos se consultan bajo demanda. */
export default function AvisosGastos({ compacto = false, onAbrir }: { compacto?: boolean; onAbrir?: (id: string) => void }) {
  const [d, setD] = useState<Resp | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const historialRef = useRef<HTMLDetailsElement>(null);
  const cargar = useCallback(async () => {
    try { const r = await fetch('/api/empleado/mis-gastos/avisos', { cache: 'no-store' }); if (r.ok) setD(await r.json()); } catch { /* No bloquea la gestión de gastos. */ }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);
  async function leerTodos() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/empleado/mis-gastos/avisos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ todos: true }) });
      if (!r.ok) throw new Error('No se pudieron marcar los avisos. Inténtalo de nuevo.');
      await cargar();
    } catch (e) { setErr(e instanceof Error ? e.message : 'No se pudieron marcar los avisos.'); }
    finally { setBusy(false); }
  }
  if (!d) return null;
  const sinLeer = d.avisos.filter(a => !a.leido);
  const revision = d.revisor && d.pendientesRevision > 0;
  if (!revision && !sinLeer.length && (compacto || !d.avisos.length)) return null;
  const reciente = sinLeer[0];
  const enlace = (a: Aviso) => d.revisor && (a.tipo === 'NUEVO_GASTO' || a.tipo === 'RESPUESTA')
    ? '/admin/gastos-nominas' : `/empleado/mis-gastos${a.gastoId ? `?gasto=${encodeURIComponent(a.gastoId)}` : ''}`;
  function abrir(a: Aviso) {
    return onAbrir && a.gastoId && !(d?.revisor && (a.tipo === 'NUEVO_GASTO' || a.tipo === 'RESPUESTA'))
      ? <button type="button" className={accion} onClick={() => onAbrir(a.gastoId!)}>Ver gasto</button>
      : <Link className={accion} href={enlace(a)}>{d?.revisor && (a.tipo === 'NUEVO_GASTO' || a.tipo === 'RESPUESTA') ? 'Revisar gastos' : 'Ver gasto'}</Link>;
  }
  return (
    <section aria-label="Avisos de gastos" style={{ fontFamily: 'var(--font-conciliar), Roboto, sans-serif' }} className={`rounded-xl border p-3 text-[#2D2A26] sm:p-4 ${revision || reciente ? 'border-amber-200 bg-amber-50' : 'border-gray-200 bg-gray-50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium"><BellAlertIcon aria-hidden="true" className="h-5 w-5 shrink-0 text-amber-700" />
          {revision ? `${d.pendientesRevision} ${d.pendientesRevision === 1 ? 'gasto por revisar' : 'gastos por revisar'}.` : reciente ? mensajes[reciente.tipo] || 'Tienes una actualización de tus gastos.' : 'No tienes avisos nuevos.'}
        </p>
        {revision ? <Link className={accion} href="/admin/gastos-nominas">Revisar gastos</Link> : reciente ? abrir(reciente) : <button type="button" className={accion} onClick={() => { if (historialRef.current) historialRef.current.open = true; }}>Ver historial</button>}
      </div>
      {!compacto && <details ref={historialRef} className="mt-2 text-sm">
        <summary className="min-h-11 cursor-pointer py-3 font-medium text-amber-900">Avisos e historial{d.noLeidos > 0 ? ` · ${d.noLeidos} sin leer` : ''}</summary>
        <ul className="mt-1 space-y-2">{d.avisos.slice(0, 15).map(a => <li key={a.id} className="rounded-lg bg-white p-3">
          <p className="break-words text-sm text-gray-700">{a.texto}</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-gray-500">{new Date(a.fecha).toLocaleDateString('es-ES')}{a.leido ? ' · Leído' : ' · Nuevo'}</span>{abrir(a)}</div>
        </li>)}</ul>
      </details>}
      {sinLeer.length > 0 && <button type="button" disabled={busy} onClick={leerTodos} className="mt-1 min-h-11 text-sm font-medium text-amber-900 underline disabled:opacity-50">{busy ? 'Marcando…' : 'Marcar avisos como leídos'}</button>}
      {err && <p role="alert" className="mt-2 text-sm text-red-700">{err}</p>}
    </section>
  );
}
