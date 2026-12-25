/** Neutral server-only shell: no client kit, data, permissions or actions. */
export default function LoadingRentabilidad() {
  return <main role="status" aria-busy="true" style={{ minHeight: '100vh', padding: 'clamp(20px, 5vw, 48px)', background: '#f9fafb', color: '#2D2A26' }}>
    <section style={{ maxWidth: 1120, margin: '0 auto' }}>
      <h1 style={{ fontSize: 28, fontWeight: 600 }}>Rentabilidad</h1>
      <p>Cargando el resumen de ingresos, costes y resultados…</p>
      <div aria-hidden="true" style={{ minHeight: 96, marginTop: 24, borderRadius: 12, borderTop: '3px solid #FF5300', background: '#e5e7eb' }} />
      <div aria-hidden="true" style={{ minHeight: 240, marginTop: 20, borderRadius: 12, background: '#e5e7eb' }} />
    </section>
  </main>;
}
