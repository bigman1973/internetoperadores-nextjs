'use client';
import { Fragment, useId, useState, type ReactNode } from 'react';
import './compact-summary.css';

/** Presentación exclusivamente: los importes y porcentajes ya vienen calculados en el DTO. */
export const COMPACT_SUMMARY_COLUMNS = [
  ['income', 'Facturación'],
  ['cost', 'Coste'],
  ['margin', 'Margen'],
  ['marginPct', 'Margen %'],
  ['afterPersonal', 'Después de personal'],
  ['afterPersonalMarginPct', 'Después de personal %'],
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

/** Sin fetch, motores, sumas, ratios ni sustitución de null por cero.
 * Los adaptadores conservan la validación y el formato de su DTO, sin un shape numérico impuesto.
 * Detalle y subgrupos quedan ocultos también en SSR hasta una acción explícita de React.
 */
export default function CompactBusinessSummary<Metric>({ rows, label, value, classForValue, zero, personalNote = true, deferDetails = false }: {
  rows: CompactSummaryRow<Metric>[];
  label: string;
  value: (metric: Metric | null | undefined, field: CompactSummaryField) => ReactNode;
  classForValue?: (metric: Metric | null | undefined, field: CompactSummaryField) => string | undefined;
  zero?: (metric: Metric | null | undefined) => boolean;
  personalNote?: boolean;
  deferDetails?: boolean;
}) {
  const instanceId = useId();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const toggle = (id: string) => setExpanded(current => ({ ...current, [id]: !current[id] }));
  let visibleIndex = 0;
  function renderRow(row: CompactSummaryRow<Metric>, parent?: CompactSummaryRow<Metric>, parentVisible = true, parentKey = '', root = row, depth = 0): ReactNode {
    const rowKey = parentKey ? `${parentKey}/${row.id}` : row.id;
    const open = expanded[rowKey] === true;
    const visible = parentVisible && (!parent || expanded[parentKey] === true);
    const rowId = `${instanceId}-${rowKey}-row`;
    const detailId = `${instanceId}-${rowKey}-detail`;
    const hasDetail = !!row.detail;
    const hasSubgroups = !!row.subgroups?.length;
    const controls = [hasDetail ? detailId : '', ...(row.subgroups ?? []).map(child => `${instanceId}-${rowKey}/${child.id}-row`)].filter(Boolean).join(' ');
    const stripe = visible && visibleIndex++ % 2 === 1;
    const classes = ['compact-summary-row', row.total ? 'tot compact-summary-total' : '', parent ? 'sub compact-summary-subgroup' : '', stripe ? 'compact-summary-stripe' : '', zero?.(row.metric) === true ? 'compact-summary-zero' : ''].filter(Boolean).join(' ');
    return <Fragment key={rowKey}>
      <tr id={rowId} className={classes} hidden={visible ? undefined : true}
        data-business-block={parent || row.total ? undefined : row.id}
        data-summary-subgroup={parent ? row.id : undefined}
        data-summary-parent={parent?.id}
        data-installation-subgroup={parent && /^inst/i.test(root.id) ? row.id : undefined}>
        <th scope="row" style={{ paddingLeft: parent ? 12 + 16 * depth : undefined }}>
          <span className="compact-summary-label">
            {row.onSelect ? <button type="button" className="lnk" title={`Filtrar documentos de ${row.label}`} onClick={row.onSelect}>{row.label}</button> : <span>{row.label}</span>}
            {(hasDetail || hasSubgroups) && <button type="button" className="compact-summary-toggle" title={`${open ? 'Ocultar' : 'Ver'} detalle de ${row.label}`} aria-expanded={open} aria-controls={controls} aria-label={`Ver detalle de ${row.label}`} onClick={() => toggle(rowKey)}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d={open ? 'm4 10 4-4 4 4' : 'm4 6 4 4 4-4'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>}
          </span>
        </th>
        {COMPACT_SUMMARY_COLUMNS.map(([field]) => <td className={['n', classForValue?.(row.metric, field)].filter(Boolean).join(' ')} key={field} data-summary-field={field}>{value(row.metric, field)}</td>)}
      </tr>
      {hasDetail && <tr id={detailId} className="compact-summary-detail" hidden={!visible || !open} data-summary-detail={row.id}><td colSpan={COMPACT_SUMMARY_COLUMNS.length + 1}>{!deferDetails || (visible && open) ? row.detail : null}</td></tr>}
      {(!deferDetails || (visible && open)) && row.subgroups?.map(subgroup => renderRow(subgroup, row, visible, rowKey, root, depth + 1))}
    </Fragment>;
  }
  return <>
    <div className="tablewrap compact-summary"><table aria-label={label}>
      <colgroup><col className="compact-summary-col-label" />{COMPACT_SUMMARY_COLUMNS.map(([field]) => <col key={field} className={/Pct$/.test(field) ? 'compact-summary-col-percent' : 'compact-summary-col-money'} />)}</colgroup>
      <thead><tr><th scope="col">Bloque</th>{COMPACT_SUMMARY_COLUMNS.map(([field, heading]) => <th scope="col" className="n" key={field}>{heading}</th>)}</tr></thead>
      <tbody>{rows.map(row => renderRow(row))}</tbody>
    </table></div>
    {personalNote && <p className="small muted" role="note" data-personal-scope>{PERSONAL_SCOPE_NOTE}</p>}
  </>;
}
