'use client';
import { publishedPeriodHref } from './published-period-query';

/** Sólo navegación. No solicita informes, no recalcula ni modifica la selección mensual. */
export default function PeriodModeSelector({ month, annual = false }: { month: string; annual?: boolean }) {
  const year = month.slice(0, 4);
  return <label>Período <select aria-label="Tipo de período de rentabilidad" value={annual ? 'year' : 'month'} onChange={event => {
    if (event.target.value === 'year') window.location.assign(publishedPeriodHref(year, window.location.hash));
    else window.location.assign(`/admin/rentabilidad?${new URLSearchParams({ month, mode: 'real' })}${window.location.hash}`);
  }}><option value="month">Mes seleccionado</option><option value="year">Año {year} (acumulado)</option></select></label>;
}
