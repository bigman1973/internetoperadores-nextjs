import type { Row } from './view-model';

function cents(value: unknown): string {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return 'pendiente';
  const n = BigInt(value), a = n < BigInt(0) ? -n : n;
  return `${n < BigInt(0) ? '−' : ''}${(a / BigInt(100)).toLocaleString('es-ES')},${String(a % BigInt(100)).padStart(2, '0')} €`;
}
/** Presentation of normalized backend evidence only. Never calculates or substitutes income. */
export default function BilledIncomeNote({ row }: { row: Row }) {
  const income = row.billedIncome;
  if (!income || !Array.isArray(income.lines)) return null;
  return <details className="small muted billed-income-note"><summary>Ingreso neto · cantidad × precio − descuento</summary>
    {income.quantity != null && <div>Cantidad total: {String(income.quantity)}</div>}
    <div>Neto validado: {cents(income.netCents)} · ingreso anterior: {cents(income.originalIncomeCents)} · variación: {cents(income.deltaCents)}. Base sin IVA; no es importe a remesar.</div>
    {income.lines.map((line: Row, index: number) => {
      const normalized = line.normalized ?? {};
      const discount = normalized.discountKind === 'NONE' ? 'sin descuento (explícito)' : normalized.discountKind === 'PERCENT' ? `${normalized.discountPercent ?? 'pendiente'} %` : normalized.discountKind === 'AMOUNT' ? `${normalized.discountAmount ?? 'pendiente'} · importe de la línea` : 'descuento pendiente';
      return <div key={`${normalized.invoiceId ?? 'pending'}-${normalized.lineId ?? index}`}>
        Factura {String(normalized.invoiceId ?? 'pendiente')} · línea {String(normalized.lineId ?? 'pendiente')}: {String(normalized.quantity ?? 'cantidad pendiente')} × {String(normalized.unitPrice ?? 'precio pendiente')} − {discount}.
        {' '}Neto {cents(line.netCents)} · {line.status === 'KNOWN' ? 'verificado' : line.status === 'CONFLICT' ? 'conflicto; no acredita ingreso completo' : 'pendiente de validación'}.
      </div>;
    })}
    <div>Procedencia normalizada conservada. Las cantidades, naturaleza y periodicidad no se infieren en esta vista; los costes pendientes siguen pendientes.</div>
  </details>;
}
export function BilledIncomeCoverageNote({ control }: { control?: Row }) {
  if (!control) return null;
  const pending = control.complete === false || control.pending === true || control.status === 'PENDING' || control.censusComplete === false;
  return pending ? <p className="note" role="note">Ingreso neto: censo incompleto o validación pendiente. Sólo se muestran las líneas acreditadas; no se infiere que falte ingreso cero ni que los costes estén completos.</p> : null;
}
