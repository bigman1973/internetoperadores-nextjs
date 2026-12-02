'use client';
import { useEffect, useState } from 'react';
import { eur, monthLabel } from '@/components/io-ui/kit';
import type { PersonalMonthlySourceSummary } from '@/lib/rentabilidad/isp-libro-personal-source';

/** Lectura voluntaria y agregada. No importa nóminas ni recalcula la foto vigente. */
export default function PersonalLibro({ month }: { month:string }) {
  const [data, setData] = useState<PersonalMonthlySourceSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); setError(''); }, [month]);
  async function read() {
    if (busy) return;
    const requestedMonth = month;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/admin/rentabilidad?${new URLSearchParams({personal:'libro',month:requestedMonth})}`, {method:'GET',credentials:'same-origin',cache:'no-store'});
      const json = await response.json();
      if (!response.ok || json.month !== requestedMonth || !['AVAILABLE','PENDING'].includes(json.state) || json.source !== 'NOMINA_MES_COSTE_TOTAL_EMPRESA' || json.allocationState !== 'PENDING_FULL_BOOK_LINES') throw new Error('PERSONAL_READ_FAILED');
      setData(json);
    } catch { setError('No se ha podido consultar la bolsa. No se ha modificado ninguna cifra.'); }
    finally { setBusy(false); }
  }
  const cents = data?.combinedPoolCents == null ? null : Number(data.combinedPoolCents);
  const amount = cents !== null && Number.isSafeInteger(cents) ? cents / 100 : null;
  const stale = data !== null && data.month !== month;
  return <section className="panel" style={{marginBottom:18}} aria-label="Personal del libro ISP en preparación">
    <div className="row" style={{justifyContent:'space-between',gap:12,flexWrap:'wrap'}}>
      <div><h2>Personal del libro ISP · en preparación</h2><p className="small muted" style={{margin:'6px 0'}}>Bolsa conjunta de {monthLabel(month)}. La fuente y el margen actuales no cambian.</p></div>
      <button type="button" className="btn small" disabled={busy} onClick={() => void read()}>{busy ? 'Consultando…' : 'Consultar bolsa conjunta'}</button>
    </div>
    <p className="small muted">Coste empresa mensual de David, descontando el porcentaje ya asignado a Draxton, más el coste empresa mensual de Esteve. Lorena queda en estructura. Sólo se muestran totales conjuntos.</p>
    {error && <p role="alert" className="small">{error}</p>}
    {data && !stale && <div aria-live="polite">
      <p><strong>{data.state === 'AVAILABLE' ? `Bolsa conjunta: ${eur(amount)}` : 'Pendiente de datos del mes'}</strong></p>
      <p className="small muted">Nóminas mensuales disponibles: {data.payrollsAvailable}/2. Porcentaje ya asignado a Draxton: {data.percentageAlreadyDraxton === null ? 'pendiente' : `${data.percentageAlreadyDraxton} %`}.</p>
      <p className="small muted">El reparto 50 % por base facturada y 50 % por contratos sin baja, y el margen después de personal, siguen pendientes de las líneas completas del libro ISP. Internet Draxton permanece en telecomunicaciones; la externalización se excluye de este reparto.</p>
    </div>}
  </section>;
}
