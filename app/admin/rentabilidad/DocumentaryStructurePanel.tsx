'use client';

import { documentaryPresentation, type DocumentaryPresentation } from './documentary-view';
import { formatStructureCents } from './StructureGroupPanel';

export default function DocumentaryStructurePanel({ structure, attribution, presentation, period, annual = false }: {
  structure?: unknown; attribution?: unknown; presentation?: DocumentaryPresentation; period: string; annual?: boolean;
}) {
  const model = presentation ?? documentaryPresentation(structure, attribution);
  if (!model) return null;
  const report = model.structure, value = annual ? report.yearly : report.monthly[period];
  const lines = report.lines.filter(line => annual ? !!report.closedThrough && line.month <= report.closedThrough : line.month === period);
  const pendingLines = (model.pendingLines ?? []).filter(line => annual ? !!report.closedThrough && line.month <= report.closedThrough : line.month === period);
  if (!value && !model.pending.length && !pendingLines.length) return null;
  return <section className="panel" aria-label="Estructura documental grupo LFGD">
    <h2>Estructura grupo LFGD · atribución documental</h2>
    <p className="help">Detalle separado del conciliador de cuatro proveedores. Coste ya incluido en TOTAL: no se reparte a clientes ni productos y no se suma de nuevo. {annual ? `Acumulado cerrado hasta ${report.closedThrough ?? 'período pendiente'}.` : `Mes ${period}.`}</p>
    {pendingLines.length > 0 && <details className="fold" open><summary>Coste real pendiente de verificar · fuera de estructura</summary><p className="help">Estos importes ya están incluidos en el producto indicado, sin cargarlos a ningún cliente. No son Estructura LFGD y no se suman de nuevo. Fuente documental de Lorena; no equivale a comprobación ISP.</p><div className="tablewrap"><table aria-label="Costes documentales pendientes de destinatario"><thead><tr><th>Mes</th><th>Proveedor / producto</th><th>Pendiente</th><th className="n">Coste real</th></tr></thead><tbody>{pendingLines.map(line => <tr key={line.key}><th scope="row">{line.month}</th><td>{line.provider}<br /><span className="small">{line.product}</span></td><td>{line.label}<details><summary>Procedencia</summary><p className="small">{line.description}</p></details></td><td className="n">{formatStructureCents(line.amountCents)}</td></tr>)}</tbody></table></div></details>}
    {model.pending.length > 0 && <details className="fold" open><summary>Atribución pendiente de completar · no equivale a coste cero</summary><ul className="small">{model.pending.map(note => <li key={note}>{note}</li>)}</ul></details>}
    {value && <div className="tablewrap"><table aria-label="Coste de estructura documental"><thead><tr><th>Ámbito</th><th className="n">Real</th><th className="n">Estimado</th><th className="n">Total conocido</th></tr></thead><tbody><tr><th scope="row">Documental · sin doble suma</th><td className="n">{formatStructureCents(value.knownCents)}</td><td className="n">{formatStructureCents(value.estimatedCents)}</td><td className="n">{formatStructureCents(value.amountCents)}</td></tr></tbody></table></div>}
    {lines.length > 0 && <details className="fold"><summary>Ver líneas documentales de estructura</summary><div className="tablewrap"><table aria-label="Líneas documentales de estructura"><thead><tr><th>Mes</th><th>Proveedor / destino</th><th>Descripción</th><th>Estado</th><th className="n">Importe</th><th>Referencia</th></tr></thead><tbody>{lines.map(line => <tr key={line.key}><th scope="row">{line.month}</th><td>{line.provider}<br /><span className="small">{line.label}</span></td><td>{line.description}</td><td>{line.state === 'REAL' ? 'Real' : 'Estimado'}{line.sourceMonth !== line.month && <span className="small"> · origen {line.sourceMonth}</span>}</td><td className="n">{formatStructureCents(line.amountCents)}</td><td>{line.invoiceNumber ?? 'Declaración documentada'}</td></tr>)}</tbody></table></div></details>}
  </section>;
}
