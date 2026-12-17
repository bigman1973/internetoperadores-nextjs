import type { ReactNode } from 'react';

type Cifra = { titulo: string; valor: ReactNode; tono?: 'verde' | 'ambar' | 'rojo'; nota?: string };
const tonos = { verde: 'text-emerald-700', ambar: 'text-amber-800', rojo: 'text-red-700' };

/** Cifras de la vista actual; no sustituye a la lista de gastos. */
export default function ResumenGastos({ cifras }: { cifras: Cifra[] }) {
  return (
    <dl aria-label="Resumen" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cifras.map(c => (
        <div key={c.titulo} className="min-w-0 rounded-xl border border-gray-200 bg-white p-3 sm:p-4">
          <dt className="text-xs font-medium text-gray-600">{c.titulo}</dt>
          <dd className="mt-1">
            <span className={`block break-words text-xl font-bold tabular-nums sm:text-2xl ${c.tono ? tonos[c.tono] : 'text-[#2D2A26]'}`}>{c.valor}</span>
            {c.nota && <span className="mt-1 block text-xs text-gray-500">{c.nota}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
