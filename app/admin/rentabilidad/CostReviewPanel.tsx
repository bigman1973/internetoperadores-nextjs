'use client';
import { useEffect, useRef, useState } from 'react';
import type { CostReview } from '@/lib/rentabilidad/cost-review';

const HASH = '#revision-costes';
const PAGE_SIZE = 25;
const topicLabels = { ZOOM: 'Zoom / Westelco', TELEFONICA: 'Telefónica · sede / línea', CLASIFICACION: 'Clasificación · residual / IT' } as const;
const money = (value: number | null) => value === null || !Number.isFinite(value) ? 'pendiente' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(value);
const monthColumns = [
  ['zoomIncome', 'Ingreso Zoom · PR17'], ['zoomCostBefore', 'Coste Zoom · PR17'], ['zoomCostProposed', 'Fuentes Zoom colocadas · hipótesis, no coste total'],
  ['ioAfterBefore', 'IO después de personal · PR17'], ['ioAfterProposed', 'IO después de personal · hipótesis Zoom'],
  ['consolidatedAfterBefore', 'Consolidado después de personal · PR17'], ['consolidatedAfterProposed', 'Consolidado después de personal · hipótesis Zoom'],
] as const;

/** Semicolon CSV, quoted and formula-safe. null remains pending, never zero. */
export function costReviewCsv(review: CostReview): string {
  const cell = (value: string | number | null): string => {
    const raw = value === null ? 'pendiente' : String(value);
    const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const rows: Array<Array<string | number | null>> = [
    ['Revisión de costes', 'PROPUESTA_NO_APLICADA'], ['Versión', review.version], ['Fuente', review.sourceLabel], ['Corte', review.asOf],
    ['Comparativa contra PR17 publicado; propuesta no guardada; diciembre abierto y costes pendientes preservados'],
    ...review.summary.map(line => ['Resumen', line]), [],
    ['Mes', ...monthColumns.map(([, label]) => label), 'Nota'],
    ...review.months.map(row => [row.month, ...monthColumns.map(([key]) => row[key]), row.note]), [],
    ['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto', 'Evidencia', 'Estado de evidencia'],
    ...review.invoices.map(row => [row.topic, row.provider, row.number, row.date, row.client, row.base, row.currentBlock, row.proposedBlock, row.evidence, row.state]), [],
    ...review.pending.map(line => ['Pendiente', line]),
  ];
  return '\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
}

function openReviewAnchor() {
  const panel = document.getElementById('revision-costes');
  if (panel instanceof HTMLDetailsElement) panel.open = true;
}

/** Native anchor, including repeated clicks on the same hash. No view/fetch. */
export function CostReviewLink() {
  return <a href={HASH} onClick={openReviewAnchor}>Revisión de costes</a>;
}

export default function CostReviewPanel({ review }: { review: CostReview }) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [topic, setTopic] = useState<'TODOS' | CostReview['invoices'][number]['topic']>('TODOS');
  const [page, setPage] = useState(0);
  useEffect(() => {
    const readHash = () => {
      if (window.location.hash !== HASH || !panel.current) return;
      panel.current.open = true;
      panel.current.scrollIntoView({ block: 'start' });
    };
    readHash();
    window.addEventListener('hashchange', readHash);
    return () => window.removeEventListener('hashchange', readHash);
  }, [review.version]);
  const invoices = review.invoices.filter(row => topic === 'TODOS' || row.topic === topic);
  const visible = invoices.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  function download() {
    const url = URL.createObjectURL(new Blob([costReviewCsv(review)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'revision-costes-propuesta-no-aplicada.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <details id="revision-costes" className="panel" ref={panel}>
    <summary><strong>Revisión de costes · propuesta no aplicada</strong></summary>
    <p role="note"><strong>PROPUESTA_NO_APLICADA · NO APLICADA.</strong> Comparativa contra PR17 publicado; propuesta no guardada; diciembre abierto y costes pendientes preservados.</p>
    <p className="small">Fuente: {review.sourceLabel} · corte: {review.asOf} · versión: {review.version}.</p>
    <p>Esta revisión es informativa y no modifica el resumen vigente, el detalle, las imputaciones ni sus cifras aceptadas. No guarda, aplica ni recalcula cambios. Los importes ausentes siguen pendientes, nunca cero.</p>
    <ul>{review.summary.map((line, index) => <li key={index}>{line}</li>)}</ul>
    <p className="small">Zoom / Westelco: casar el coste con su venta, sin mensualizar. Telefónica: propuesta de reimputación por sede / línea empresarial. Residual de abril e IT de enero–febrero: revisar clasificación según evidencia, sin reclasificar el informe vigente.</p>
    <h2>Comparativa mensual · PR17 frente a hipótesis condicionada Zoom</h2>
    <p><strong>Hipótesis, no resultado acreditado.</strong> Solo si se confirman los seis candidatos de cliente y la misma cuenta/licencia/período. Efecto acreditado actual: 0,00 €. Personal y estimaciones congelados; Telefónica e IT no se mezclan en esta tabla. El cero en «fuentes colocadas» solo describe estas compras, no certifica coste total ni margen Zoom.</p>
    <div className="tablewrap"><table aria-label="Comparativa mensual de propuesta no aplicada">
      <thead><tr><th scope="col">Mes</th>{monthColumns.map(([key, label]) => <th scope="col" className="n" key={key}>{label}</th>)}<th scope="col">Nota / pendientes</th></tr></thead>
      <tbody>{review.months.map(row => <tr key={row.month}><th scope="row">{row.month}</th>{monthColumns.map(([key]) => <td className="n" key={key}>{money(row[key])}</td>)}<td style={{ whiteSpace: 'normal', minWidth: 220 }}>{row.note}</td></tr>)}</tbody>
    </table></div>
    <h2>Inventario de facturas · evidencia y propuesta</h2>
    <p className="small">ACREDITADO describe la evidencia de la fila; no significa que se haya aplicado el cambio. Sólo referencias empresariales mínimas, sin OCR ni datos de líneas personales.</p>
    <label>Tema <select value={topic} onChange={event => { setTopic(event.target.value as typeof topic); setPage(0); }}>
      <option value="TODOS">Todos</option>{Object.entries(topicLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <div className="tablewrap"><table aria-label="Inventario de facturas de la propuesta">
      <thead><tr>{['Tema', 'Proveedor', 'Factura', 'Fecha', 'Cliente / sede empresarial', 'Base EUR', 'Bloque actual', 'Bloque propuesto · no aplicado', 'Evidencia', 'Estado de evidencia'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{visible.map((row, index) => <tr key={`${row.topic}-${row.number}-${index}`}>
        <td>{topicLabels[row.topic]}</td><td>{row.provider}</td><th scope="row">{row.number}</th><td>{row.date}</td><td>{row.client}</td><td className="n">{money(row.base)}</td>
        <td>{row.currentBlock}</td><td>{row.proposedBlock}</td><td style={{ whiteSpace: 'normal', minWidth: 240 }}>{row.evidence}</td><td>{row.state}</td>
      </tr>)}{visible.length === 0 && <tr><td colSpan={10}>Sin facturas en este tema.</td></tr>}</tbody>
    </table></div>
    <div className="row"><span className="small">{invoices.length} facturas · página {page + 1} de {Math.max(1, Math.ceil(invoices.length / PAGE_SIZE))}</span>
      <button type="button" disabled={page === 0} onClick={() => setPage(current => current - 1)}>Anterior</button>
      <button type="button" disabled={(page + 1) * PAGE_SIZE >= invoices.length} onClick={() => setPage(current => current + 1)}>Siguiente</button>
    </div>
    <h2>Pendientes preservados</h2>
    <ul>{review.pending.map((line, index) => <li key={index}>{line}</li>)}</ul>
    <button type="button" onClick={download}>Exportar CSV · propuesta no aplicada</button>
    <p className="small">Descarga local de la comparativa, todas las facturas y pendientes, sin filtrar; no envía datos ni guarda cambios.</p>
  </details>;
}
