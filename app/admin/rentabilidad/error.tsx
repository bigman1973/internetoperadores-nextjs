'use client';

import { IoShell } from '@/components/io-ui/kit';

export default function ErrorRentabilidad({ reset }: { reset: () => void }) {
  return <IoShell><main className="wrap"><section className="view" role="alert">
    <h1>Rentabilidad no disponible</h1>
    <p>No se pudo cargar el resumen. Tus datos no han cambiado.</p>
    <div><button type="button" className="btn primary" onClick={reset}>Volver a intentar</button></div>
  </section></main></IoShell>;
}
