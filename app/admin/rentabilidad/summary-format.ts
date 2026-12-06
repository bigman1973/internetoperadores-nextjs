/** Presentación pura: recibe euros/porcentajes ya calculados; no reconstruye ratios ni sustituye null. */
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const moneyFormats = new Map<number, Intl.NumberFormat>();
const percentFormat = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });

/** Agrupación exacta también para cuatro dígitos y DESPUÉS de redondear (999,6 → 1.000). */
export function summaryMoney(value: unknown, decimals = 0): string {
  if (!finite(value)) return 'pendiente';
  let formatter = moneyFormats.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat('es-ES', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });
    moneyFormats.set(decimals, formatter);
  }
  const [integer, fraction] = formatter.format(Math.abs(value)).split(',');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  // Un importe que redondea a cero no debe mostrar el signo menos de −0.
  const negative = value < 0 && /[1-9]/.test(integer + (fraction ?? ''));
  return `${negative ? '−' : ''}${grouped}${fraction === undefined ? '' : `,${fraction}`} €`;
}

export function summaryPercent(value: unknown): string {
  return finite(value) ? `${percentFormat.format(value).replace(/^-/, '−')} %` : 'pendiente';
}

/** decimals=2 se reserva para el detalle; la tabla y los KPI usan el valor predeterminado. */
export function summaryValue(value: unknown, field = '', decimals = 0): string {
  return /Pct$/.test(field) ? summaryPercent(value) : summaryMoney(value, decimals);
}

export type SummaryPercentTone = 'bad' | 'low' | 'good' | 'neutral';
/** El umbral se evalúa sobre el dato original, nunca sobre el porcentaje redondeado. */
export function summaryPercentTone(value: unknown): SummaryPercentTone {
  if (!finite(value)) return 'neutral';
  if (value < 0) return 'bad';
  if (value <= 15) return 'low';
  if (value > 25) return 'good';
  return 'neutral';
}

function metricValue(metric: unknown, field: string): unknown {
  return metric !== null && typeof metric === 'object' ? (metric as Record<string, unknown>)[field] : undefined;
}

/** Sin shape obligatorio: los adaptadores legacy pueden pasar valores previamente validados. */
export function summaryMetricClass(metric: unknown, field: string): string | undefined {
  return field === 'marginPct' || field === 'afterPersonalMarginPct'
    ? `summary-pct--${summaryPercentTone(metricValue(metric, field))}` : undefined;
}

/** Sólo cuatro ceros numéricos conocidos: ni null ni neto cero con ingreso/coste activos. */
export function summaryZeroMetric(metric: unknown): boolean {
  return ['income', 'cost', 'margin', 'afterPersonal'].every(field => {
    const value = metricValue(metric, field);
    return finite(value) && value === 0;
  });
}
