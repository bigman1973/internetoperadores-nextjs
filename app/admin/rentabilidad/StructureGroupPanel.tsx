'use client';

import type { PublicStructureReport, PublicStructureAmounts } from '@/lib/rentabilidad/fast-summary';

const monthLabel = (value: string) => {
  const names = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const match = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(value);
  return match ? `${names[Number(match[2]) - 1]} ${match[1]}` : 'período pendiente';
};

const euro = (cents: string | null | undefined) => {
  if (cents == null || !/^-?\d+$/.test(cents)) return 'pendiente';
  const n = Number(cents);
  if (!Number.isSafeInteger(n)) return 'pendiente';
  return (n / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const stateLabel = (state: string) => state === 'REAL' ? 'Real' : state === 'ESTIMADO' ? 'Estimado' : 'Pendiente';
const amount = (report: PublicStructureReport, period: string, annual: boolean): PublicStructureAmounts | null => {
  if (annual) return report.yearly;
  return report.monthly[period] ?? null;
};

export default function StructureGroupPanel({ report, period, annual = false }: { report?: PublicStructureReport; period: string; annual?: boolean }) {
  if (!report || report.controls.noClientProductAllocation !== true) return null;
  const value = amount(report, period, annual);
  if (!value) return null;
  const through = annual ? report.closedThrough : period;
  const lines = report.lines.filter(line => annual ? !!report.closedThrough && line.month <= report.closedThrough : line.month === period);
  return <section className="panel" aria-label="Estructura grupo LFGD">
    <h2>{report.label}</h2>
    <p className="help">Coste ya incluido en TOTAL · {annual ? `enero–${monthLabel(through ?? period)}` : monthLabel(period)}. No se reparte a clientes ni productos y no se suma de nuevo.</p>
    <div className="tablewrap"><table aria-label={`Resumen ${report.label}`}><thead><tr><th>Coste de estructura</th><th className="n">Real</th><th className="n">Estimado</th><th className="n">Pendiente</th><th>Estado</th></tr></thead><tbody><tr><th scope="row">Total estructura</th><td className="n">{euro(value.knownCents)}</td><td className="n">{euro(value.estimatedCents)}</td><td className="n">{euro(value.pendingCents)}</td><td><span className={`pill ${value.pending ? 'mod' : 'ok'}`}>{value.pending ? 'Pendiente · no es cero' : 'Real'}</span></td></tr></tbody></table></div>
    <details className="fold"><summary>Detalle por proveedor y línea</summary><div className="foldbody">
      {value.unknownLines > 0 && <p className="small" role="note">{value.unknownLines} línea{value.unknownLines === 1 ? '' : 's'} sin importe conocido; no se interpreta como cero.</p>}
      <div className="tablewrap"><table aria-label={`Líneas ${report.label}`}><thead><tr><th>Mes</th><th>Proveedor</th><th>Descripción</th><th>Estado</th><th className="n">Importe</th><th>Referencia</th></tr></thead><tbody>{lines.map(line => <tr key={line.key}><th scope="row">{monthLabel(line.month)}</th><td>{line.provider}</td><td>{line.description || 'Detalle pendiente'}</td><td>{stateLabel(line.state)}</td><td className="n">{euro(line.amountCents)}</td><td>{line.invoiceNumber ?? 'Referencia pendiente'}</td></tr>)}{!lines.length && <tr><td colSpan={6}>Sin líneas publicables para este período.</td></tr>}</tbody></table></div>
    </div></details>
  </section>;
}

export { euro as formatStructureCents };
