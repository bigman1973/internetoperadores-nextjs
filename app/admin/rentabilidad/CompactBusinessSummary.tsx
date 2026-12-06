'use client';
import { Fragment, useId, useState, type ReactNode } from 'react';

/** Presentación exclusivamente: los importes y porcentajes ya vienen calculados en el DTO. */
export const COMPACT_SUMMARY_COLUMNS = [
  ['income', 'Facturación'],
  ['cost', 'Coste'],
  ['margin', 'Margen'],
  ['marginPct', 'Margen %'],
  ['afterPersonal', 'Después de personal'],
] as const;
export type CompactSummaryField = (typeof COMPACT_SUMMARY_COLUMNS)[number][0];
export const PERSONAL_SCOPE_NOTE = 'Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.';

export interface CompactSummaryRow<Metric> {
  id: string;
  label: string;
  metric?: Metric | null;
  detail?: ReactNode;
  subgroups?: CompactSummaryRow<Metric>[];
  total?: boolean;
  onSelect?: () => void;
}

/** No fetch, imports de motores, CSS/fonts, sumas, ratios ni sustitución de null por cero.
 * Las filas de detalle/subgrupos quedan ocultas también en SSR hasta una acción explícita.
 * El adaptador legacy conserva sus helpers de presentación; el fast usa sólo su DTO PR18.
 */
export default function CompactBusinessSummary<Metric>({ rows, label, value, personalNote = true }: {
  rows: CompactSummaryRow<Metric>[];
  label: string;
  value: (metric: Metric | null | undefined, field: CompactSummaryField) => ReactNode;
  personalNote?: boolean;
}) {
  const instanceId = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setExpanded(current => ({ ...current, [id]: !current[id] }));
  function renderRow(row: CompactSummaryRow<Metric>, parent?: CompactSummaryRow<Metric>) {
    const open = expanded[row.id] === true;
    const visible = !parent || expanded[parent.id] === true;
    const detailId = `${instanceId}-${row.id}-detail`;
    return <Fragment key={row.id}>
      <tr className={row.total ? 'tot' : parent ? 'sub' : undefined} hidden={visible ? undefined : true}
        data-business-block={parent || row.total ? undefined : row.id}
        data-installation-subgroup={parent ? row.id : undefined}>
        <th scope="row" style={{ whiteSpace: 'normal', position: 'static', paddingLeft: parent ? 24 : undefined }}>
          {row.onSelect ? <button type="button" className="lnk" title={`Filtrar documentos de ${row.label}`} onClick={row.onSelect}>{row.label}</button> : row.label}
          {row.detail && <button type="button" className="btn ghost small" style={{ padding: '2px 6px', marginLeft: 6 }} aria-expanded={open} aria-controls={detailId} aria-label={`Ver detalle de ${row.label}`} onClick={() => toggle(row.id)}>{open ? 'Ocultar detalle' : 'Ver detalle'}</button>}
        </th>
        {COMPACT_SUMMARY_COLUMNS.map(([field]) => <td className="n" key={field}>{value(row.metric, field)}</td>)}
      </tr>
      {row.detail && <tr id={detailId} className="sub" hidden={!visible || !open} data-summary-detail={row.id}><td colSpan={6} style={{ whiteSpace: 'normal' }}>{row.detail}</td></tr>}
      {row.subgroups?.map(subgroup => renderRow(subgroup, row))}
    </Fragment>;
  }
  return <>
    <div className="tablewrap"><table aria-label={label}><thead><tr><th>Bloque</th>{COMPACT_SUMMARY_COLUMNS.map(([field, heading]) => <th className="n" key={field}>{heading}</th>)}</tr></thead><tbody>{rows.map(row => renderRow(row))}</tbody></table></div>
    {personalNote && <p className="small muted" role="note" data-personal-scope>{PERSONAL_SCOPE_NOTE}</p>}
  </>;
}
