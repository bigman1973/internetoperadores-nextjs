import { IoShell } from '@/components/io-ui/kit';

export default function LoadingRentabilidad() {
  return <IoShell><main className="wrap" role="status" aria-busy="true"><section className="view">
    <h1>Rentabilidad</h1>
    <p>Cargando el resumen de ingresos, costes y resultados…</p>
    <div className="panel" aria-hidden="true" style={{ minHeight: 96, borderTop: '3px solid #FF5300' }} />
    <div className="panel" aria-hidden="true" style={{ minHeight: 240 }} />
  </section></main></IoShell>;
}
