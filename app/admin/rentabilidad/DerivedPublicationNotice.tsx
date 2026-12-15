'use client';

import { useRef, useState } from 'react';
import type { DerivedPublicationStatus } from '@/lib/rentabilidad/derived-publication-status';

export const DERIVED_PUBLICATION_API = '/api/admin/rentabilidad/derived-publication';

/** Publication metadata is separate from the sealed financial payload. No polling,
 * financial mutation, recalculate call or automatic retry belongs in this notice. */
export default function DerivedPublicationNotice({ publicationStatus, readOnly = false }: {
  publicationStatus?: DerivedPublicationStatus | null; readOnly?: boolean;
}) {
  const lock = useRef(false);
  const [requesting, setRequesting] = useState(false);
  const [requested, setRequested] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  if (!publicationStatus?.pending) return null;

  async function requestPublication() {
    if (readOnly || lock.current || requested) return;
    lock.current = true; setRequesting(true); setError(''); setMessage('');
    try {
      const response = await fetch(DERIVED_PUBLICATION_API, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'request' }),
      });
      if (!response.ok) throw Error(response.status === 401 || response.status === 403
        ? 'No tienes permiso para solicitar la actualización. La lectura sigue disponible.'
        : 'No se pudo confirmar la solicitud. Recarga la página para comprobar su estado antes de repetir.');
      const result = await response.json();
      if (typeof result.pending !== 'boolean' || typeof result.revision !== 'string' || typeof result.phase !== 'string') {
        throw Error('No se pudo confirmar la solicitud. Recarga la página para comprobar su estado antes de repetir.');
      }
      setRequested(true);
      setMessage(result.pending
        ? 'Actualización solicitada. Se mantiene el último paquete coherente; recarga la página más tarde para comprobar la publicación.'
        : 'La publicación ya está actualizada. Recarga la página para leerla.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo confirmar la solicitud.');
    } finally { lock.current = false; setRequesting(false); }
  }

  return <aside className="note" aria-label="Estado de publicación derivada">
    <p role="status"><strong>{`pendiente de actualizar (revisión ${publicationStatus.servedRevision} → ${publicationStatus.currentRevision})`}</strong></p>
    <p className="small">Las cifras corresponden al último paquete coherente publicado. Consultar esta página no lo reconstruye ni lo marca como vigente.</p>
    <button type="button" className="btn" disabled={readOnly || requesting || requested} onClick={() => void requestPublication()}>
      {requesting ? 'Solicitando actualización…' : requested ? 'Actualización solicitada' : 'Actualizar publicación'}
    </button>
    {readOnly && <p className="small">Solo lectura: no se pueden solicitar actualizaciones desde esta sesión.</p>}
    {message && <p role="status" className="small">{message}</p>}
    {error && <p role="alert" className="small">{error}</p>}
    {(message || error) && <button type="button" className="btn" onClick={() => window.location.reload()}>Recargar página</button>}
  </aside>;
}
